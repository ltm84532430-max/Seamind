"""Time series and cross-sectional diagnostics on observed dates."""

import numpy as np
import pandas as pd
from models import sampled, scores
from sklearn.linear_model import Ridge
from sklearn.model_selection import TimeSeriesSplit
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler


def study_series(df, c, notify, version):
    date, price, asset = c["order"], c["target"], c["asset"]
    if not date or not price:
        raise ValueError("请指定日期和数值列")
    if asset and asset in [date, price, *c["features"]]:
        raise ValueError("标的列须独立于日期、价格和因子")
    if price in c["features"]:
        raise ValueError("价格不能作为因子")
    window, horizon = c["window"], c["horizon"]
    if not 2 <= window <= 120 or not 1 <= horizon <= 60:
        raise ValueError("窗口或预测期超出范围")
    if len(c["features"]) > 12:
        raise ValueError("一次最多分析 12 个因子")
    notify("对齐观测日期")
    df = df.copy()
    df[date] = pd.to_datetime(
        df[date].astype(str), utc=True, errors="raise", format="mixed"
    )
    if df[date].isna().any() or (asset and df[asset].isna().any()):
        raise ValueError("日期或标的包含空值")
    for k in [price, *c["features"]]:
        df[k] = pd.to_numeric(df[k], errors="raise")

    def wide(k):
        mat = (
            df.pivot(index=date, columns=asset, values=k)
            if asset
            else df.set_index(date)[[k]]
        )
        mat = mat.sort_index()
        if not mat.index.is_unique:
            raise ValueError("日期重复，请选择标的列或先去重")
        if c["freq"]:
            mat = mat.resample(c["freq"], closed="right", label="right").last()
        return mat.replace([np.inf, -np.inf], np.nan).dropna(how="all")

    if asset and df[date].nunique() * df[asset].nunique() > 2000000:
        raise ValueError("日期与标的组合过多，请先筛选")
    prices = wide(price)
    s = prices.iloc[:, 0].dropna()
    if len(s) < max(20, window + horizon + 8):
        raise ValueError("有效观测太少，请减小窗口或提高采样频率")
    moving = s.rolling(window).mean()
    vol = s.rolling(window).std()

    def trace(v):
        return [[str(v.index[i]), float(v.iloc[i])] for i in sampled(v, 240)]

    m = dict(
        key="series",
        metrics={
            "观测数": len(s),
            "标的数": prices.shape[1],
            "末期均值": moving.iloc[-1],
            "末期标准差": vol.iloc[-1],
        },
        seriesName=str(prices.columns[0]),
        series={
            "原始值": trace(s),
            "移动均值": trace(moving.dropna()),
            "移动标准差": trace(vol.dropna()),
        },
    )
    try:
        from statsmodels.tsa.stattools import acf, pacf, adfuller
        from statsmodels.tsa.seasonal import seasonal_decompose

        lags = min(40, len(s) // 2 - 1)
        m["acf"] = acf(s, nlags=lags).tolist()
        m["pacf"] = pacf(s, nlags=lags, method="ywm").tolist()
        m["metrics"]["ADF p 值"] = adfuller(s, maxlag=min(12, lags - 1), autolag=None)[
            1
        ]
        if len(s) >= 2 * c["period"]:
            parts = seasonal_decompose(s, period=c["period"])
            for k, v in [
                ("趋势", parts.trend),
                ("季节项", parts.seasonal),
                ("残差", parts.resid),
            ]:
                m["series"][k] = trace(v.dropna())
        else:
            m["warning"] = "季节分解至少需要两个完整周期"
    except (ImportError, ValueError, np.linalg.LinAlgError) as err:
        m["warning"] = str(err)
    notify("滚动验证 · Ridge")
    if window * len(s) > 10000000:
        raise ValueError("窗口过大，请缩小数据量")
    z = np.lib.stride_tricks.sliding_window_view(s.to_numpy(), window)[:-horizon]
    y = s.to_numpy()[window + horizon - 1 :]
    folds = TimeSeriesSplit(n_splits=max(c["folds"], 3), gap=horizon - 1 + c["gap"])
    m["foldScores"] = []
    for a, b in folds.split(z):
        reg = make_pipeline(StandardScaler(), Ridge()).fit(z[a], y[a])
        m["foldScores"].append(scores(y[b], reg.predict(z[b]), False))
    m["metrics"]["滚动 MAE"] = np.mean([v["MAE"] for v in m["foldScores"]])
    if asset and c["features"]:
        if prices.shape[1] < 3:
            raise ValueError("横截面分析至少需要 3 个标的")
        m["factors"] = []
        groups = c["groups"]

        def future(h):
            return (prices.shift(-h) / prices - 1).replace([np.inf, -np.inf], np.nan)

        returns = future(horizon)
        for name in c["features"]:
            notify("横截面 · " + name)
            x = wide(name).reindex_like(prices)
            valid = x.notna() & returns.notna()
            good = valid.sum(axis=1) >= 3
            a = x.where(valid).loc[good]
            b = returns.loc[good].where(a.notna())
            ic = a.corrwith(b, axis=1)
            rank = a.rank(axis=1).corrwith(b.rank(axis=1), axis=1)
            # Portfolios are selected before observing future returns.
            group = np.ceil(x.rank(axis=1, pct=True) * groups)
            bucket = [
                returns.where(group == i).mean(axis=1).mean()
                for i in range(1, groups + 1)
            ]
            top = (group == groups).astype(float)
            weights = top.div(top.sum(axis=1).replace(0, np.nan), axis=0)
            valid_dates = (weights.gt(0) & returns.isna()).sum(axis=1) == 0
            gross = (weights * returns).sum(axis=1, min_count=1).where(valid_dates)
            turnover = weights.diff().abs().sum(axis=1, min_count=1) / 2
            net = gross - turnover * c["cost"] / 10000
            decay = {
                str(h): x.corrwith(future(h), axis=1).mean()
                for h in sorted({1, 2, 5, 10, 20, horizon})
                if h < len(x)
            }
            m["factors"].append(
                dict(
                    name=name,
                    IC=ic.mean(),
                    RankIC=rank.mean(),
                    observations=ic.count(),
                    groups=bucket,
                    turnover=turnover.mean(),
                    net=net.mean(),
                    decay=decay,
                )
            )
        m["correlation"] = df[c["features"]].corr().values.tolist()
    return dict(
        version=version,
        evaluation=version,
        counts=[len(s), 0, 0],
        dropped=0,
        models=[m],
    )
