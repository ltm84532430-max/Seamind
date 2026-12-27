"""Kernel control plane and isolated process entry point."""

import importlib.metadata
import json
import math
import os
from pathlib import Path
import re
import sqlite3
import sys
import time
import uuid

ROOT = Path.home() / ".seamind" / "ml-lab"
PACKAGES = [
    "numpy",
    "pandas",
    "duckdb",
    "pyarrow",
    "openpyxl",
    "xlrd",
    "scipy",
    "matplotlib",
    "numba",
    "scikit-learn",
    "statsmodels",
    "xgboost",
    "lightgbm",
    "umap-learn",
    "torch",
    "optuna",
    "psutil",
]


def versions():
    v = {"python": sys.version.split()[0]}
    for name in PACKAGES:
        try:
            v[name] = importlib.metadata.version(name)
        except importlib.metadata.PackageNotFoundError:
            v[name] = None
    return v


def clean(x):
    if isinstance(x, dict):
        return {str(k): clean(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [clean(t) for t in x]
    if type(x).__module__ == "numpy":
        return clean(x.tolist())
    if isinstance(x, float) and not math.isfinite(x):
        return None
    if isinstance(x, str):
        return x[:512]
    return x


def encode(x):
    return json.dumps(
        x, ensure_ascii=False, allow_nan=False, default=str, separators=(",", ":")
    )


def sql(query, *args):
    db = sqlite3.connect(ROOT / "runs.sqlite")
    try:
        with db:
            return db.execute(query, args).fetchall()
    finally:
        db.close()


def update(run, state, message, progress=None):
    sql(
        "UPDATE runs SET state=?,message=?,progress=?,updated=? WHERE id=?",
        state,
        message,
        encode(clean(progress or {})),
        time.time(),
        run,
    )


def load_request(folder):
    return json.loads((folder / "request.json").read_text(encoding="utf-8"))


def dataset(request, explorer, folder=None):
    import duckdb

    cfg = request["config"]
    src = request["source"]
    cols = list(
        dict.fromkeys(
            k
            for k in [cfg["order"], cfg["target"], cfg["asset"], *cfg["features"]]
            if k
        )
    )
    if not cols:
        raise ValueError("请选择字段")
    row_limit = min(500000, 10000000 // max(1, len(cfg["features"])))
    if any(a["op"] in ("median", "mean", "outlier") for a in request["actions"]):
        raise ValueError("请撤销全表均值、中位数或异常筛选，改用训练集填补")
    with duckdb.connect(config={"threads": 2}) as db:
        explorer["attach"](db, src)
        projection = ",".join(map(explorer["ident"], cols))
        query = (
            "SELECT "
            + projection
            + " FROM ("
            + explorer["plan"](request["actions"])
            + f") AS selected LIMIT {row_limit + 1}"
        )
        if folder is not None:
            db.execute(
                "COPY ("
                + query
                + ") TO "
                + explorer["literal"](str(folder / "input.parquet"))
                + " (FORMAT PARQUET)"
            )
        else:
            return db.execute(query).df()


def worker(folder):
    import threading

    start = time.monotonic()
    run = folder.name
    status = {}
    stop = threading.Event()

    def watch():
        try:
            import psutil

            process = psutil.Process()
        except ImportError:
            process = None
        while not stop.wait(0.5):
            if (folder / "cancel").exists():
                try:
                    update(run, "cancelled", "已取消")
                    (folder / "input.parquet").unlink(missing_ok=True)
                finally:
                    os._exit(0)
            if process:
                status["peakMB"] = round(
                    max(status.get("peakMB", 0), process.memory_info().rss / 1048576), 1
                )
                status["cpuSeconds"] = round(sum(process.cpu_times()[:2]), 2)
            if int(time.monotonic() - start) % 5 == 0:
                sql("UPDATE runs SET updated=? WHERE id=?", time.time(), run)

    thread = threading.Thread(target=watch, daemon=True)
    thread.start()
    snapshot = folder / "input.parquet"
    try:
        update(run, "running", "读取数据")
        req = load_request(folder)
        if snapshot.exists():
            import duckdb

            with duckdb.connect(config={"threads": 2}) as db:
                df = db.read_parquet(str(snapshot)).df()
            snapshot.unlink()
        else:
            import explore

            df = dataset(req, vars(explore))
        from models import train_batch

        def save(key, obj):
            if not req["config"]["save"]:
                return None
            import joblib

            if not re.fullmatch("[a-z]+", key):
                raise ValueError("模型名无效")
            path = folder / (key + ".joblib")
            joblib.dump(obj, path, compress=3)
            return str(path)

        def progress(msg, **detail):
            update(run, "running", msg, detail)

        data = train_batch(df, req["config"], progress, save)
        data.update(status)
        data["seconds"] = time.monotonic() - start
        (folder / "results.json").write_text(encode(clean(data)), encoding="utf-8")
        update(run, "done", "已完成")
    except Exception as exc:
        import traceback

        traceback.print_exc()
        update(run, "failed", (str(exc) or type(exc).__name__)[:650])
    finally:
        stop.set()
        snapshot.unlink(missing_ok=True)


def recipe(request, modules, script):
    # Keep the cell self-contained and readable, also when optional libraries are absent.
    reader = modules["explore"].split("def scalar(")[0]
    loader = script[script.index("def dataset(") : script.index("def worker(")]
    body = "\n".join([modules[k] for k in ("models", "neural", "series")])
    body = re.sub(r"(?m)^[ \t]*from (models|neural|series) import .+$", "", body)
    return "\n".join(
        [
            "# Seamind · 训练配方。请先准备原文件或同名变量。",
            "import json",
            "_ml_request = json.loads(" + repr(encode(request)) + ")",
            "_ml_reader = dict(__name__='reader', env=globals())",
            "exec(" + repr(reader) + ", _ml_reader)",
            loader,
            "_ml_data = dataset(_ml_request, _ml_reader)",
            body,
            "ml_results = train_batch(_ml_data, _ml_request['config'], lambda msg, **kw: print(msg), lambda key,obj: None)",
            "for _model in ml_results['models']: print(_model['key'], _model.get('metrics', _model.get('error')), _model.get('test', ''))",
        ]
    )


def launch(request, env, script):
    import subprocess

    run = uuid.uuid4().hex
    folder = ROOT / run
    folder.mkdir(mode=0o700)
    source = request["source"]
    cfg = request["config"]
    if not cfg["models"] or len(cfg["models"]) > 24:
        raise ValueError("请至少选择一个模型")
    if not 1 <= cfg["jobs"] <= 2 or not 1 <= cfg["trials"] <= 20:
        raise ValueError("请检查搜索参数")
    modules = request.pop("modules")
    if source["kind"] == "variable":
        scope = {"__name__": "dataset", "env": env}
        exec(modules["explore"], scope)
        dataset(request, scope, folder)
    try:
        request["versions"] = versions()
        (folder / "recipe.py").write_text(
            recipe(request, modules, script), encoding="utf-8"
        )
        (folder / "request.json").write_text(encode(request), encoding="utf-8")
        for name in ("models", "neural", "series", "explore"):
            (folder / (name + ".py")).write_text(modules[name], encoding="utf-8")
        runner = folder / "run.py"
        runner.write_text(script, encoding="utf-8")
        sql(
            "INSERT INTO runs VALUES(?,?,?,?,?,?,?,?,?)",
            run,
            time.time(),
            "running",
            "正在启动",
            "{}",
            time.time(),
            source["name"][:120],
            cfg["task"],
            ", ".join(cfg["models"]),
        )
        with (folder / "log.txt").open("wb") as log:
            proc = subprocess.Popen(
                [sys.executable, "-B", "-X", "utf8", str(runner)],
                cwd=folder,
                stdin=subprocess.DEVNULL,
                stdout=log,
                stderr=log,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                env=dict(
                    os.environ,
                    OMP_NUM_THREADS="1",
                    OPENBLAS_NUM_THREADS="1",
                    MKL_NUM_THREADS="1",
                    MKL_THREADING_LAYER="SEQUENTIAL",
                ),
            )
        import threading

        def reap():
            code = proc.wait()
            if code == 0:
                return
            (folder / "input.parquet").unlink(missing_ok=True)
            sql(
                "UPDATE runs SET state='failed',message=? WHERE id=? AND state='running'",
                f"训练进程已退出（{code}），请查看实验目录的 log.txt",
                run,
            )

        threading.Thread(target=reap, daemon=True).start()
    except Exception:
        (folder / "input.parquet").unlink(missing_ok=True)
        update(run, "failed", "无法启动 Python 进程")
        raise
    return {"id": run}


def dispatch(req, env, script):
    ROOT.mkdir(mode=0o700, parents=True, exist_ok=True)
    sql(
        "CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY,created REAL,state TEXT,message TEXT,progress TEXT,updated REAL,name TEXT,task TEXT,models TEXT)"
    )
    op = req["op"]
    if op == "start":
        return launch(req, env, script)
    if op == "history":
        rows = sql(
            "SELECT id,created,state,name,task,models FROM runs ORDER BY created DESC LIMIT 21 OFFSET ?",
            max(0, int(req.get("offset", 0))),
        )
        return dict(
            items=[
                dict(id=i, created=t, state=s, name=n, task=k, models=m)
                for i, t, s, n, k, m in rows[:20]
            ],
            more=len(rows) > 20,
            versions=versions(),
            executable=sys.executable,
        )
    run = req["id"]
    if not re.fullmatch("[0-9a-f]{32}", run):
        raise ValueError("实验编号无效")
    folder = ROOT / run
    rows = sql("SELECT state,message,progress,updated FROM runs WHERE id=?", run)
    if not rows:
        raise ValueError("找不到实验")
    state, msg, progress, updated = rows[0]
    if state == "running" and time.time() - updated > 180:
        state, msg = "failed", "工作进程失去响应，请查看 log.txt"
        update(run, state, msg)
    if op == "cancel" and state == "running":
        (folder / "cancel").touch()
    if op == "recipe":
        return (folder / "recipe.py").read_text(encoding="utf-8")
    if op == "detail":
        if state != "done":
            raise ValueError("实验尚未完成")
        data = json.loads((folder / "results.json").read_text(encoding="utf-8"))
        index = req.get("index")
        if index is not None:
            return data["models"][index]
        data["models"] = [
            {
                k: m[k]
                for k in ("key", "metrics", "test", "seconds", "error", "params")
                if k in m
            }
            for m in data["models"]
        ]
        return data
    return dict(
        id=run,
        state=state,
        message=msg,
        progress=json.loads(progress),
        folder=str(folder),
        request=load_request(folder),
    )


if __name__ == "__main__":
    worker(Path(__file__).resolve().parent)
elif __name__ == "__seamind_ml__":
    request = globals()["req"]
    result = encode(dispatch(request, globals()["env"], globals()["script"]))
    offset = request.get("chunk", 0)
    print(
        encode(
            dict(
                chunk=result[offset : offset + 24000], more=len(result) > offset + 24000
            )
        )
    )
