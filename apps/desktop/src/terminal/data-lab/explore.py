"""Executed in an isolated namespace inside the active local notebook kernel."""

import decimal
import json
import math
import os

# requestCode injects these values into this isolated namespace.
env = globals().get("env", {})


def ident(name):
    return '"' + name.replace('"', '""') + '"'


def literal(value):
    return "'" + str(value).replace("'", "''") + "'"


def source_expression(source):
    if source["kind"] == "variable":
        name = source["name"]
        if not name.isidentifier() or name.startswith("_"):
            raise ValueError("变量名无效")
        if name not in env:
            raise ValueError("变量已失效，请重新运行产生该变量的单元格")
        if type(env[name]).__name__ == "Series":
            return name + ".to_frame()"
        return name
    path = source["path"]
    if not os.path.isfile(path):
        raise ValueError("找不到本地文件，请重新选择")
    ext = path.rsplit(".", 1)[-1].lower()
    readers = {
        "parquet": "read_parquet",
        "pq": "read_parquet",
        "csv": "read_csv",
        "tsv": "read_csv",
        "json": "read_json",
        "jsonl": "read_json",
        "ndjson": "read_json",
    }
    if ext in readers:
        if any(c in path for c in "*?["):
            raise ValueError("文件名包含通配符，请改名后再打开")
        return "_db." + readers[ext] + "(" + repr(path) + ")"
    if ext in ("xlsx", "xls"):
        return "__import__('pandas').read_excel(" + repr(path) + ")"
    if ext in ("arrow", "ipc", "feather"):
        return (
            "__import__('pyarrow.feather', fromlist=['read_table']).read_table("
            + repr(path)
            + ")"
        )
    raise ValueError("暂不支持此文件格式")


def attach(db, src):
    expr = source_expression(src)
    if src["kind"] == "variable":
        obj = env[src["name"]]
        if type(obj).__name__ == "Series":
            obj = obj.to_frame()
        db.register("source_data", obj)
    else:
        path = src["path"]
        if expr.startswith("_db."):
            reader = expr[4 : expr.index("(")]
            getattr(db, reader)(path).create_view("source_data")
        elif "read_excel" in expr:
            import pandas as pd

            db.register("source_data", pd.read_excel(path))
        else:
            import pyarrow.feather as feather

            db.register("source_data", feather.read_table(path))
    return expr


def numeric(t):
    return t.split("(")[0] in (
        "TINYINT",
        "SMALLINT",
        "INTEGER",
        "BIGINT",
        "HUGEINT",
        "UTINYINT",
        "USMALLINT",
        "UINTEGER",
        "UBIGINT",
        "UHUGEINT",
        "FLOAT",
        "DOUBLE",
        "REAL",
        "DECIMAL",
    )


def plan(actions):
    sql = 'SELECT * FROM "source_data"'
    for i, action in enumerate(actions):
        field = action["field"]
        op = action["op"]
        col = ident(field)
        value = action.get("value", "")
        base = f"(\n{sql}\n) AS step_{i}"
        select = "*"
        suffix = ""
        if op == "dedup":
            select = "DISTINCT *"
        elif op == "repeated":
            suffix = f" QUALIFY count(*) OVER (PARTITION BY step_{i}) > 1"
        elif op == "missing":
            suffix = f" WHERE {col} IS NULL"
        elif op == "drop":
            suffix = f" WHERE {col} IS NOT NULL"
        elif op == "contains":
            suffix = f" WHERE contains(lower(CAST({col} AS VARCHAR)), lower({literal(value)}))"
        elif op in ("=", "!=", ">", ">=", "<", "<="):
            suffix = f" WHERE {col} {op} {literal(value)}"
        elif op == "outlier":
            # One subquery, no full result materialized in the webview.
            def quant(q):
                return f"quantile_cont({col}, {q}) OVER ()"

            q1, q3 = quant(0.25), quant(0.75)
            spread = f"1.5 * ({q3} - {q1})"
            suffix = f" QUALIFY {col} < {q1} - {spread} OR {col} > {q3} + {spread}"
        else:
            if op in ("median", "mean"):
                agg = "median" if op == "median" else "avg"
                replacement = f"coalesce({col}, {agg}({col}) OVER ())"
            elif op == "fill":
                replacement = f"coalesce({col}, {literal(value)})"
            elif op == "trim":
                replacement = f"trim(CAST({col} AS VARCHAR))"
            elif op == "cast" and value in (
                "DOUBLE",
                "BIGINT",
                "DATE",
                "TIMESTAMP",
                "VARCHAR",
                "BOOLEAN",
            ):
                replacement = f"try_cast({col} AS {value})"
            else:
                raise ValueError("未知处理步骤")
            select = f"* REPLACE ({replacement} AS {col})"
        sql = f"SELECT {select} FROM {base}{suffix}"
    return sql


def scalar(v):
    if v is None or isinstance(v, bool):
        return v
    if isinstance(v, (int, float)):
        if not math.isfinite(v) or (isinstance(v, int) and abs(v) > 9007199254740991):
            return str(v)
        return v
    if isinstance(v, decimal.Decimal):
        return str(v)
    s = str(v)
    return s if len(s) <= 240 else s[:239] + "…"


def describe(db, fields):
    exprs = []
    slices = {}
    for name, dtype in fields:
        col = ident(name)
        metrics = dict(
            missing=f"count(*) - count({col})", distinct=f"count(DISTINCT {col})"
        )
        if numeric(dtype):
            metrics.update(
                min=f"min({col})",
                max=f"max({col})",
                mean=f"avg({col})",
                std=f"stddev_pop({col})",
                skew=f"skewness({col})",
                q1=f"quantile_cont({col}, 0.25)",
                median=f"median({col})",
                q3=f"quantile_cont({col}, 0.75)",
            )
        slices[name] = (len(exprs), list(metrics))
        exprs.extend(metrics.values())
    if not exprs:
        return []
    vals = db.execute("SELECT " + ", ".join(exprs) + " FROM scoped").fetchone()
    result = []
    histograms = []
    for name, dtype in fields:
        start, keys = slices[name]
        stats = {k: scalar(vals[start + j]) for j, k in enumerate(keys)}
        stats.update(name=name, type=dtype)
        result.append(stats)
        if numeric(dtype) and stats["min"] is not None:
            lo, hi = float(stats["min"]), float(stats["max"])
            if not (math.isfinite(lo) and math.isfinite(hi)):
                continue
            col = ident(name)
            b = f"least(11, greatest(0, floor((CAST({col} AS DOUBLE) - ({lo})) / {hi - lo or 1.0} * 12)))"
            histograms.append(
                f"SELECT {len(result) - 1}, {b} AS bucket, count(*) FROM scoped WHERE {col} IS NOT NULL GROUP BY 2"
            )
            stats["bins"] = [0] * 12
    if histograms:
        for idx, bucket, count in db.execute(" UNION ALL ".join(histograms)).fetchall():
            result[idx]["bins"][int(bucket)] = count
    return result


def plot_sql(chart):
    kind = chart["kind"]
    x, y, z = (ident(chart.get(key, "")) for key in ("x", "y", "z"))
    agg = chart["agg"]
    if agg not in ("avg", "sum", "min", "max", "count"):
        raise ValueError("不支持此聚合")
    if kind == "hist" or kind == "density":
        # Explicit empty bins keep distances and probability densities meaningful.
        return (
            f"WITH points AS (SELECT try_cast({x} AS DOUBLE) AS v FROM scoped), "
            "limits AS (SELECT min(v) lo, (max(v)-min(v))/40 w FROM points WHERE isfinite(v)), "
            "bins AS (SELECT least(39, floor((v-lo)/coalesce(nullif(w,0),1))) b, count(*) freq "
            "FROM points, limits WHERE isfinite(v) GROUP BY 1) "
            "SELECT lo + (i+0.5)*w AS center, coalesce(freq,0) AS freq "
            "FROM limits CROSS JOIN range(40) AS r(i) LEFT JOIN bins ON b=i "
            "WHERE lo IS NOT NULL AND (w>0 OR i=0) ORDER BY i"
        )
    if kind == "box":
        return (
            f"SELECT {x}, min({y}), quantile_cont({y},0.25), median({y}), "
            f"quantile_cont({y},0.75), max({y}) FROM scoped WHERE {y} IS NOT NULL GROUP BY 1 ORDER BY 1"
        )
    if kind in ("scatter", "scatter3d", "surface"):
        cols = [x, y] if kind == "scatter" else [x, y, z]
        return (
            f"SELECT {', '.join(cols)} FROM scoped WHERE "
            + " AND ".join(c + " IS NOT NULL" for c in cols)
            + " ORDER BY ALL"
        )
    if kind == "candle":
        cols = [x] + [ident(chart[key]) for key in ("open", "close", "low", "high")]
        if chart.get("volume"):
            cols.append(ident(chart["volume"]))
        return f"SELECT {', '.join(cols)} FROM scoped ORDER BY ALL"
    if kind == "heat":
        return f"SELECT {x},{y},{agg}({z}) FROM scoped GROUP BY 1,2 ORDER BY 1,2"
    extra = f", {agg}({z})" if chart.get("z") else ""
    return f"SELECT {x}, {agg}({y}){extra} FROM scoped GROUP BY 1 ORDER BY 1"


def explore(db, req):
    expr = attach(db, req["source"])
    sql = plan(req["actions"])
    schema = [(c[0], c[1]) for c in db.execute("DESCRIBE " + sql).fetchall()]
    if len(schema) > 512:
        raise ValueError("超过 512 列，请先在代码中选择要分析的字段")
    fields = [dict(name=n, type=t, numeric=numeric(t)) for n, t in schema]
    if req["mode"] == "compare":
        return dict(
            fields=fields,
            total=db.execute(f"SELECT count(*) FROM ({sql})").fetchone()[0],
        )
    scope = req["scope"]
    page = max(0, int(req["page"]))
    size = 25
    sort = req.get("sort")
    raw_total = db.execute(f"SELECT count(*) FROM ({sql})").fetchone()[0]
    order = ""
    if sort:
        order = (
            "\nORDER BY "
            + ident(sort["field"])
            + (" DESC" if sort["desc"] else " ASC")
            + " NULLS LAST"
        )
    page = min(
        page,
        max(
            0, ((min(2000, raw_total) if scope == "sample" else raw_total) - 1) // size
        ),
    )
    scoped = sql + order
    if scope == "sample":
        scoped = (
            f"SELECT * FROM ({sql}) USING SAMPLE reservoir(2000 ROWS) REPEATABLE (42)"
            + order
        )
    elif scope == "page":
        scoped += f"\nLIMIT {size} OFFSET {page * size}"
    # Freeze the random sample across all aggregates in this request.
    db.execute(
        ("CREATE TEMP TABLE" if scope != "all" else "CREATE TEMP VIEW")
        + " scoped AS "
        + scoped
    )
    total = (
        raw_total
        if scope == "all"
        else db.execute("SELECT count(*) FROM scoped").fetchone()[0]
    )
    out = dict(
        fields=fields,
        total=total,
        rawTotal=raw_total,
        page=page,
        expr=expr,
        sql=sql + order,
        scoped=scoped,
    )
    mode = req["mode"]
    start = max(0, int(req["columnPage"])) * 8
    if mode == "quality":
        out["stats"] = describe(db, schema[start : start + 8])
        out["duplicates"] = (
            total
            - db.execute(
                "SELECT count(*) FROM (SELECT DISTINCT * FROM scoped)"
            ).fetchone()[0]
        )
    elif mode == "corr":
        nums = [n for n, t in schema if numeric(t)][start : start + 8]
        out["names"] = nums
        if nums:
            metrics = [f"corr({ident(a)}, {ident(b)})" for a in nums for b in nums]
            out["values"] = [
                scalar(v)
                for v in db.execute(
                    "SELECT " + ",".join(metrics) + " FROM scoped"
                ).fetchone()
            ]
    elif mode == "plot":
        query = plot_sql(req["chart"])
        out["plotSql"] = query
        rows = db.execute(query + " LIMIT 501").fetchall()
        out["rows"] = [[scalar(v) for v in row] for row in rows[:500]]
        out["limited"] = len(rows) > 500
    else:
        cols = ", ".join(ident(n) for n, t in schema[start : start + 8])
        offset = 0 if scope == "page" else page * size
        rows = (
            db.execute(
                f"SELECT {cols} FROM scoped LIMIT {size} OFFSET {offset}"
            ).fetchall()
            if cols
            else []
        )
        out["rows"] = [[scalar(v) for v in row] for row in rows]
    return out


def main(request):
    import sys

    try:
        import duckdb
    except ImportError as exc:
        raise ValueError(
            f"DuckDB 加载失败，请检查当前解释器 {sys.executable} 的 duckdb 安装情况。{exc}"
        ) from exc
    with duckdb.connect(":memory:", config={"threads": 2}) as db:
        result = explore(db, request)
    result["runtime"] = {
        "executable": sys.executable,
        "python": sys.version.split()[0],
        "duckdb": duckdb.__version__,
    }
    payload = json.dumps(
        result, ensure_ascii=False, allow_nan=False, separators=(",", ":")
    )
    if len(payload.encode("utf-8")) > 58000:
        if "rows" not in result:
            raise ValueError("字段或步骤过长，请精简后重试")
        result["rows"] = [
            [s[:32] + "…" if isinstance(s, str) and len(s) > 32 else s for s in row]
            for row in result["rows"]
        ]
        result["limited"] = True
        payload = json.dumps(
            result, ensure_ascii=False, allow_nan=False, separators=(",", ":")
        )
        if len(payload.encode("utf-8")) > 58000:
            raise ValueError("预览结果过宽，请减少字段或先聚合")
    print(payload)


if __name__ == "__seamind_explorer__":
    main(globals()["req"])
