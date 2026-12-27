"""Shared training logic for the notebook recipe and the isolated worker."""

import hashlib
import time
import numpy as np
import pandas as pd
from sklearn import metrics
from sklearn.pipeline import make_pipeline
from sklearn.model_selection import (
    train_test_split,
    TimeSeriesSplit,
    KFold,
    StratifiedKFold,
)
from sklearn.impute import SimpleImputer
from sklearn.preprocessing import StandardScaler, LabelEncoder, OneHotEncoder
from sklearn.compose import ColumnTransformer
from sklearn.linear_model import LinearRegression, Ridge, Lasso, LogisticRegression
from sklearn.svm import SVC
from sklearn.neighbors import KNeighborsClassifier
from sklearn.ensemble import (
    RandomForestRegressor,
    RandomForestClassifier,
    IsolationForest,
)
from sklearn.cluster import KMeans, DBSCAN, kmeans_plusplus
from sklearn.decomposition import PCA

NETS = ("mlp", "cnn", "lstm")
SPACE = {
    "ridge": ("alpha", [0.01, 0.1, 1.0, 10.0, 100.0]),
    "lasso": ("alpha", [0.0001, 0.001, 0.01, 0.1, 1.0]),
    "logistic": ("C", [0.01, 0.1, 1.0, 10.0, 100.0]),
    "svm": ("C", [0.01, 0.1, 1.0, 10.0, 100.0]),
    "knn": ("n_neighbors", [3, 5, 7, 11, 15]),
    "forest": ("max_depth", [3, 5, 8, 12, 18]),
    "xgb": ("max_depth", [2, 3, 5, 7, 9]),
    "lgbm": ("num_leaves", [7, 15, 31, 63, 127]),
    "rolling": ("alpha", [0.01, 0.1, 1.0, 10.0, 100.0]),
}


def fingerprint(frame):
    h = hashlib.sha256(repr(list(zip(frame.columns, map(str, frame.dtypes)))).encode())
    h.update(pd.util.hash_pandas_object(frame, index=True).values.tobytes())
    return h.hexdigest()


def split_rows(df, c):
    n = len(df)
    if n < 15:
        raise ValueError("至少需要 15 条有效记录")
    test = int(n * c["test"] / 100)
    val = int(n * c["validation"] / 100)
    gap = c["gap"] if c["order"] else 0
    cut = n - test - val - gap * 2
    if min(val, test) < 1 or cut < 5:
        raise ValueError("样本不足，请调整比例或间隔")
    if c["order"]:
        times = df[c["order"]].to_numpy()
        # Equal timestamps always stay together. Gap is expressed in rows.
        b = int(np.searchsorted(times, times[n - test]))
        if b <= gap + val:
            raise ValueError("时间戳重复过多，无法切分测试集")
        a = int(np.searchsorted(times, times[b - gap - val]))
        if a - gap < 5 or b - gap <= a:
            raise ValueError("请检查时间字段和间隔，至少需要 3 个不同时间段")
        return np.arange(a - gap), np.arange(a, b - gap), np.arange(b, n)
    idx = np.arange(n)
    labels = df[c["target"]] if c["task"] == "classification" else None
    rest, te = train_test_split(
        idx, test_size=test, random_state=c["seed"], stratify=labels
    )
    tr, va = train_test_split(
        rest,
        test_size=val,
        random_state=c["seed"],
        stratify=None if labels is None else labels.iloc[rest],
    )
    return tr, va, te


def make_transform(X, c):
    num = list(X.select_dtypes(include="number").columns)
    cat = [k for k in X if k not in num]
    impute = SimpleImputer(strategy=c["fill"], fill_value=0, keep_empty_features=True)
    return ColumnTransformer(
        [
            ("num", make_pipeline(impute, StandardScaler()), num),
            (
                "cat",
                make_pipeline(
                    SimpleImputer(strategy="constant", fill_value="(缺失)"),
                    OneHotEncoder(
                        handle_unknown="ignore", max_categories=32, sparse_output=False
                    ),
                ),
                cat,
            ),
        ],
        verbose_feature_names_out=False,
    )


def make_model(key, c, params):
    cls = c["task"] == "classification"
    seed = c["seed"]
    if key in ("linear", "ridge", "lasso", "rolling", "logistic", "svm", "knn"):
        return {
            "linear": LinearRegression,
            "ridge": Ridge,
            "lasso": Lasso,
            "rolling": Ridge,
            "logistic": LogisticRegression,
            "svm": SVC,
            "knn": KNeighborsClassifier,
        }[key](**params)
    if key == "forest":
        return (RandomForestClassifier if cls else RandomForestRegressor)(
            n_estimators=80, random_state=seed, n_jobs=1, **params
        )
    if key == "xgb":
        import xgboost as xgb

        return (xgb.XGBClassifier if cls else xgb.XGBRegressor)(
            n_jobs=1, random_state=seed, **params
        )
    if key == "lgbm":
        import lightgbm as lgb

        return (lgb.LGBMClassifier if cls else lgb.LGBMRegressor)(
            n_jobs=1, verbosity=-1, random_state=seed, **params
        )
    raise ValueError("未知模型")


def scores(y, p, cls):
    if cls:
        return dict(
            Accuracy=metrics.accuracy_score(y, p),
            Precision=metrics.precision_score(y, p, average="macro", zero_division=0),
            Recall=metrics.recall_score(y, p, average="macro", zero_division=0),
            F1=metrics.f1_score(y, p, average="macro", zero_division=0),
        )
    return dict(
        MAE=metrics.mean_absolute_error(y, p),
        RMSE=np.sqrt(metrics.mean_squared_error(y, p)),
        R2=metrics.r2_score(y, p) if len(y) > 1 else None,
    )


def sampled(a, limit=200):
    return np.linspace(0, len(a) - 1, min(len(a), limit), dtype=int)


def preview_projection(z, labels=None):
    return [
        [
            float(z[i, 0]),
            float(z[i, 1]) if z.shape[1] > 1 else 0.0,
            str(labels[i]) if labels is not None else "",
        ]
        for i in sampled(z, 400)
    ]


def unsupervised(key, X, c):
    pre = make_transform(X, c)
    z = pre.fit_transform(X)
    options = dict(random_state=c["seed"])
    if key == "umap":
        from umap import UMAP

        model = UMAP(n_components=2, **options)
    else:
        model = {
            "pca": PCA(n_components=2, **options),
            "kmeans": KMeans(n_clusters=c["groups"], n_init=10, **options),
            "dbscan": DBSCAN(eps=c["epsilon"], min_samples=5),
            "isolation": IsolationForest(n_jobs=1, **options),
        }[key]
    details = {}
    if key in ("pca", "umap"):
        points = model.fit_transform(z)
        if key == "pca":
            details["components"] = [
                list(zip(pre.get_feature_names_out(), vec))[:32]
                for vec in model.components_
            ]
            details["metrics"] = {
                "解释方差": float(sum(model.explained_variance_ratio_))
            }
        else:
            details["metrics"] = {"嵌入维数": 2}
        labels = None
    else:
        if key == "kmeans":
            centers = kmeans_plusplus(
                z, n_clusters=c["groups"], random_state=c["seed"]
            )[0]
            model.set_params(init=centers.copy(), n_init=1)
        labels = model.fit_predict(z)
        view = PCA(n_components=2, **options) if z.shape[1] > 1 else None
        points = view.fit_transform(z) if view else z
        details["metrics"] = {
            "异常或噪声": int((labels == -1).sum()),
            "分组数": len(set(labels) - {-1}),
        }
        if key == "kmeans":
            details["metrics"]["惯性"] = model.inertia_
            details["centers"] = (
                view.transform(model.cluster_centers_)
                if view
                else model.cluster_centers_
            ).tolist()
            # Replay Lloyd updates from the same initial centers for visualization.
            history = []
            for _ in range(15):
                history.append((view.transform(centers) if view else centers).tolist())
                cluster = metrics.pairwise_distances_argmin(z, centers)
                newer = np.array(
                    [
                        z[cluster == i].mean(0) if np.any(cluster == i) else row
                        for i, row in enumerate(centers)
                    ]
                )
                if np.allclose(newer, centers):
                    break
                centers = newer
            details["centerPath"] = history
    details["projection"] = preview_projection(points, labels)
    details["projectionTitle"] = "UMAP 投影" if key == "umap" else "主成分投影"
    details["examples"] = [
        dict(
            row=int(X.index[i]) + 1,
            actual=None,
            predicted=str(labels[i]) if labels is not None else str(points[i].round(4)),
            inputs=X.iloc[i].to_dict(),
        )
        for i in (
            np.flatnonzero(labels == -1)[:8]
            if labels is not None and -1 in labels
            else range(min(8, len(X)))
        )
    ]
    return details, make_pipeline(pre, model)


def variants(key, c, evaluate, notify):
    space = SPACE.get(key)
    if not space or c["search"] == "single":
        return evaluate({}) + [{}, []]
    param, values = space
    if c["search"] == "random":
        values = np.random.default_rng(c["seed"]).permutation(values).tolist()
    trials = []

    def one(value, trial=None):
        result = evaluate({param: value}, trial)
        val = result[0]["metrics"]
        loss = 1 - val["F1"] if "F1" in val else val["MAE"]
        trials.append({"parameter": param, "value": value, "loss": float(loss)})
        notify(f"{key} · 第 {len(trials)} 组参数", trials=trials.copy())
        return loss

    if c["search"] == "tpe":
        import optuna

        study = optuna.create_study(
            sampler=optuna.samplers.TPESampler(seed=c["seed"], n_startup_trials=3),
            pruner=optuna.pruners.MedianPruner(n_startup_trials=2, n_warmup_steps=0),
        )

        def objective(t):
            value = (
                t.suggest_int(param, min(values), max(values))
                if isinstance(values[0], int)
                else t.suggest_float(param, min(values), max(values), log=True)
            )
            try:
                return one(value, t)
            except optuna.TrialPruned:
                trials.append(dict(parameter=param, value=value, pruned=True))
                raise

        study.optimize(objective, n_trials=c["trials"], n_jobs=1)
        best = study.best_params
    else:
        from concurrent.futures import ThreadPoolExecutor

        with ThreadPoolExecutor(max_workers=c["jobs"]) as pool:
            list(pool.map(one, values[: c["trials"]]))
        best = {param: min(trials, key=lambda t: t["loss"])["value"]}
    return evaluate(best) + [best, trials]


def train_batch(df, c, notify, save):
    df = df.reset_index(drop=True)
    target = c["target"]
    features = c["features"]
    order = c["order"]
    task = c["task"]
    cls = task == "classification"
    if len(df) > 500000 or len(df) * len(features) > 10000000:
        raise ValueError("请先筛选数据，实验限制 50 万行和 1000 万个输入值")
    if not features and task != "series" and c["models"] != ["arima"]:
        raise ValueError("请选择特征")
    if len(set(features)) != len(features) or len(features) > 64:
        raise ValueError("请选择至多 64 个不同特征")
    version = fingerprint(df)
    if order and (order in features or order == target):
        raise ValueError("时间字段须独立于特征和目标")
    if task == "series":
        from series import study_series

        return study_series(df, c, notify, version)
    if not order and c["folds"] > 1:
        raise ValueError("滚动验证需要时间字段")
    if not 0 < c["test"] < 100 or not 0 < c["validation"] < 100 or c["gap"] < 0:
        raise ValueError("请检查切分比例和间隔")
    if task != "unsupervised" and target in features:
        raise ValueError("目标不能作为输入")
    if order:
        if not pd.api.types.is_numeric_dtype(df[order]):
            df[order] = pd.to_datetime(df[order], errors="raise", utc=True)
        if df[order].isna().any():
            raise ValueError("时间字段有缺失值")
        df = df.sort_values(order, kind="stable")
        if df[order].duplicated().any() and any(
            k in ("rolling", "arima", "cnn", "lstm") for k in c["models"]
        ):
            raise ValueError("序列模型需要每个时间点一条记录，请先按标的筛选或聚合")
    raw = df.copy()
    if task != "unsupervised":
        df = df.dropna(subset=[target])
        if not cls:
            df = df.copy()
            df[target] = pd.to_numeric(df[target], errors="raise")
        tr, va, te = split_rows(df, c)
        encoder = LabelEncoder().fit(df[target].iloc[tr]) if cls else None
        if cls and not 2 <= len(encoder.classes_) <= 50:
            raise ValueError("分类训练集需含 2 至 50 个类别")
        y = encoder.transform(df[target]) if cls else df[target].to_numpy(dtype=float)
        labels = list(map(str, encoder.classes_)) if cls else []
        evaluation = (
            fingerprint(df.iloc[np.r_[va, te]][[target]]) + f"-{len(va)}-{len(te)}"
        )
        counts = [len(tr), len(va), len(te)]
    else:
        evaluation = version
        counts = [len(df), 0, 0]
    X = df[features].copy()
    for k in features:
        if not pd.api.types.is_numeric_dtype(X[k]):
            X[k] = X[k].astype("string").astype(object).where(X[k].notna(), np.nan)
    ncols = sum(
        1 if pd.api.types.is_numeric_dtype(X[k]) else min(32, X[k].nunique() + 1)
        for k in features
    )
    if ncols * len(df) > 15000000:
        raise ValueError("类别编码后过宽，请减少字段或筛选样本")
    out = dict(
        version=version,
        evaluation=evaluation,
        counts=counts,
        dropped=len(raw) - len(df),
        models=[],
    )
    best = None
    best_loss = float("inf")
    for key in c["models"]:
        started = time.monotonic()
        notify("训练 · " + key)
        try:

            def evaluate(params, trial=None):
                if trial is not None or c["folds"] > 1:
                    scores_by_fold = []
                    cv = (
                        TimeSeriesSplit(n_splits=max(2, c["folds"]), gap=c["gap"])
                        if order
                        else (StratifiedKFold if cls else KFold)(
                            3, shuffle=True, random_state=c["seed"]
                        )
                    )
                    for i, (a, b) in enumerate(cv.split(tr, y[tr])):
                        ti, vi = tr[a], tr[b]
                        if order:
                            ti = ti[
                                df[order].iloc[ti].to_numpy() < df[order].iloc[vi[0]]
                            ]
                        model = make_pipeline(
                            make_transform(X, c), make_model(key, c, params)
                        )
                        model.fit(X.iloc[ti], y[ti])
                        sc = scores(y[vi], model.predict(X.iloc[vi]), cls)
                        scores_by_fold.append(sc)
                        if trial is not None:
                            import optuna

                            trial.report(float(1 - sc["F1"] if cls else sc["MAE"]), i)
                            if trial.should_prune():
                                raise optuna.TrialPruned()
                model = make_pipeline(make_transform(X, c), make_model(key, c, params))
                model.fit(X.iloc[tr], y[tr])
                pred = model.predict(X.iloc[va])
                extra = {"metrics": scores(y[va], pred, cls)}
                if c["folds"] > 1:
                    extra["foldScores"] = scores_by_fold
                return [extra, model, pred, lambda X=X: model.predict(X.iloc[te])]

            if task == "unsupervised":
                if key == "dbscan" and len(X) > 15000:
                    raise ValueError("DBSCAN 请先筛选至 15000 行以内")
                extra, model = unsupervised(key, X, c)
                params = (
                    {"groups": c["groups"]}
                    if key == "kmeans"
                    else {"epsilon": c["epsilon"]}
                    if key == "dbscan"
                    else {}
                )
                trials = []
            else:
                if key in NETS:
                    from neural import fit_net

                    extra, model, pred, test = fit_net(
                        key, X, y, tr, va, te, c, labels, notify
                    )
                    params = {
                        k: c[k]
                        for k in ["epochs", "lr", "optimizer", "window", "hidden"]
                    }
                    trials = []
                elif key == "arima":
                    from statsmodels.tsa.arima.model import ARIMA

                    if not order or cls:
                        raise ValueError("ARIMA 需要时间排序的回归数据")
                    model = ARIMA(y[tr], order=(1, 1, 1)).fit()
                    pred = np.asarray(model.forecast(len(df) - len(tr)))[va - len(tr)]

                    def test(model=model):
                        return np.asarray(model.forecast(len(df) - len(tr)))[
                            te - len(tr)
                        ]

                    extra = {"metrics": scores(y[va], pred, False)}
                    params = {"order": [1, 1, 1]}
                    trials = []
                else:
                    if key == "svm" and len(X) > 30000:
                        raise ValueError("SVM 请先筛选至 30000 行以内")
                    if key == "rolling":
                        if not order:
                            raise ValueError("滑窗回归需要时间字段")
                        if ncols * len(X) * c["window"] > 15000000:
                            raise ValueError("滑窗过大，请减少字段、窗口或行数")
                        base = X
                        X = pd.concat(
                            [
                                base.shift(j).add_suffix("_lag" + str(j))
                                for j in range(1, c["window"] + 1)
                            ],
                            axis=1,
                        )
                    try:
                        extra, model, pred, test, params, trials = variants(
                            key, c, evaluate, notify
                        )
                    finally:
                        if key == "rolling":
                            X = base
                if hasattr(model, "steps"):
                    est = model.steps[-1][1]
                    names = model.steps[0][1].get_feature_names_out()
                    columns = model.steps[0][1].transformers_[0][2]
                    if columns:
                        extra["imputation"] = dict(
                            zip(
                                columns,
                                model.steps[0][1]
                                .named_transformers_["num"][0]
                                .statistics_,
                            )
                        )
                    imp = getattr(est, "feature_importances_", None)
                    if hasattr(est, "coef_"):
                        imp = np.abs(np.atleast_2d(est.coef_)).mean(0)
                    if imp is not None:
                        extra["importance"] = sorted(
                            zip(names, imp), key=lambda v: -v[1]
                        )[:20]
                    if (
                        key in ("linear", "ridge", "lasso", "forest")
                        and not cls
                        and columns
                    ):
                        field = columns[0]
                        train_x = X[field].iloc[tr].dropna()
                        if train_x.nunique() > 1:
                            # A one-variable partial dependence slice through a real reference row.
                            median = train_x.median()
                            reference = X.loc[[(train_x - median).abs().idxmin()]]
                            grid = np.linspace(train_x.min(), train_x.max(), 80)
                            plane = reference.iloc[
                                np.zeros(len(grid), dtype=int)
                            ].copy()
                            plane[field] = grid
                            ix = va[X[field].iloc[va].notna().to_numpy()]
                            ix = ix[sampled(ix)]
                            extra["fit"] = dict(
                                field=field,
                                reference=int(reference.index[0]) + 1,
                                line=np.c_[grid, model.predict(plane)].tolist(),
                                observations=np.c_[
                                    X[field].iloc[ix].astype(float), y[ix]
                                ].tolist(),
                            )
                    if cls and len(labels) == 2:
                        score = (
                            model.decision_function(X.iloc[va])
                            if hasattr(est, "decision_function")
                            else model.predict_proba(X.iloc[va])[:, 1]
                        )
                        if len(np.unique(y[va])) == 2:
                            fp, tp, _ = metrics.roc_curve(y[va], score)
                            extra["roc"] = np.c_[fp, tp][sampled(fp)].tolist()
                            extra["metrics"]["AUC"] = metrics.roc_auc_score(
                                y[va], score
                            )
                    if key in ("logistic", "svm") and len(labels) == 2:
                        matrix = model.steps[0][1].transform(X.iloc[tr])
                        if matrix.shape[1] >= 2:
                            grid = np.linspace(-3, 3, 25)
                            xx, yy = np.meshgrid(grid, grid)
                            plane = np.tile(np.median(matrix, axis=0), (xx.size, 1))
                            plane[:, :2] = np.c_[xx.ravel(), yy.ravel()]
                            extra["projection"] = preview_projection(matrix, y[tr])
                            extra["projectionTitle"] = (
                                f"{names[0]} × {names[1]} · 其他特征固定在训练中位数"
                            )
                            extra["boundary"] = (
                                est.decision_function(plane).reshape(xx.shape).tolist()
                            )
                            if key == "svm":
                                extra["supports"] = preview_projection(
                                    est.support_vectors_
                                )
                actual = y[va]
                if cls:
                    extra["labels"] = labels
                    extra["confusion"] = metrics.confusion_matrix(
                        actual, pred, labels=list(range(len(labels)))
                    ).tolist()
                    err = (actual != pred).astype(int)
                else:
                    err = np.abs(actual - pred)
                    extra["points"] = np.c_[actual, pred][sampled(actual)].tolist()
                    extra["residuals"] = np.histogram(actual - pred, bins=20)[
                        0
                    ].tolist()
                    # Validation MSE of prediction + u * standardized feature + v.
                    if key != "arima":
                        first = next(
                            (
                                k
                                for k in features
                                if pd.api.types.is_numeric_dtype(X[k])
                            ),
                            None,
                        )
                        if first:
                            x = X[first].iloc[va].astype(float).fillna(0).to_numpy()
                            x = (x - x.mean()) / (x.std() or 1)
                            r = pred - actual
                            extra["surface"] = [
                                float(x @ x / len(x)),
                                float(2 * x @ r / len(x)),
                                float(2 * r.mean()),
                                float(r @ r / len(x)),
                            ]
                            extra["axis"] = first
                worst = np.argsort(-err, kind="stable")[:8]

                def sample_input(i):
                    if key == "arima":
                        return {order: df[order].iloc[i]}
                    if key == "rolling":
                        return {
                            f"{k}_lag{j}": X[k].iloc[i - j] if i >= j else None
                            for j in range(1, c["window"] + 1)
                            for k in features
                        }
                    return raw.loc[df.index[i], features].to_dict()

                def transformed(i):
                    if key in ("arima", "rolling"):
                        return {}
                    pre = model["pre"] if key in NETS else model.steps[0][1]
                    vector = pre.transform(X.iloc[[i]])[0]
                    return dict(list(zip(pre.get_feature_names_out(), vector))[:48])

                extra["examples"] = [
                    dict(
                        row=int(df.index[va[i]]) + 1,
                        actual=labels[int(actual[i])] if cls else actual[i],
                        predicted=labels[int(pred[i])] if cls else pred[i],
                        error=err[i],
                        inputs=dict(list(sample_input(va[i]).items())[:64]),
                        transformed=transformed(va[i]),
                    )
                    for i in worst
                    if not cls or err[i]
                ]
            artifact = save(
                key, dict(model=model, labels=labels if cls else [], config=c)
            )
            record = dict(
                key=key,
                params=params,
                trials=trials,
                artifact=artifact,
                seconds=time.monotonic() - started,
                **extra,
            )
            if task != "unsupervised":
                score = extra["metrics"]
                loss = 1 - score["F1"] if cls else score["MAE"]
                if loss < best_loss:
                    best_loss = loss
                    best = (record, test)
            out["models"].append(record)
        except Exception as exc:
            out["models"].append(dict(key=key, error=str(exc)[:480]))
    if best:
        winner, test = best
        winner["test"] = scores(y[te], test(), cls)
    if not any("metrics" in m for m in out["models"]):
        raise ValueError(
            " / ".join(m["key"] + " · " + m["error"] for m in out["models"])
        )
    return out
