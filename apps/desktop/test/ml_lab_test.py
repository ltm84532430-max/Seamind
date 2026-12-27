import sys
import unittest
import tempfile
import time
from pathlib import Path
import os
import numpy as np
import pandas as pd

LAB = Path(__file__).resolve().parents[1] / "src" / "terminal" / "data-lab"
sys.path.insert(0, str(LAB))
import jobs  # noqa: E402
import models  # noqa: E402

CFG = dict(
    task="regression",
    target="y",
    features=["x", "cat"],
    models=["linear", "ridge"],
    order="",
    asset="",
    gap=0,
    validation=15,
    test=15,
    seed=42,
    fill="median",
    folds=1,
    search="single",
    jobs=2,
    trials=3,
    window=4,
    groups=3,
    epsilon=0.5,
    horizon=1,
    cost=8,
    period=7,
    freq="",
    save=False,
)
frame = pd.DataFrame(
    dict(
        x=np.arange(100),
        cat=["a", "b"] * 50,
        y=np.arange(100) * 3 + 1,
        t=np.arange(100),
    )
)


def train(df, **opts):
    return models.train_batch(
        df.copy(), dict(CFG, **opts), lambda *a, **kw: None, lambda *a: None
    )


class MLTest(unittest.TestCase):
    def test_selection(self):
        df = frame.copy()
        df.loc[85:, "x"] = 1e6
        data = train(df, order="t", search="grid", folds=3)
        self.assertEqual(data["counts"], [70, 15, 15])
        self.assertEqual(len(data["models"][0]["fit"]["line"]), 80)
        self.assertEqual(sum("test" in m for m in data["models"]), 1)
        self.assertEqual(data["models"][0]["imputation"]["x"], 34.5)
        self.assertEqual(len(data["models"][1]["trials"]), 3)
        self.assertEqual(len(data["models"][1]["foldScores"]), 3)
        self.assertGreater(data["models"][0]["test"]["MAE"], 1e5)
        with self.assertRaises(ValueError):
            train(df, features=["y"])

    def test_time(self):
        df = frame.assign(t=frame.t // 4)
        a, b, d = models.split_rows(df, dict(CFG, order="t", gap=2))
        self.assertTrue(df.t[a[-1]] < df.t[b[0]] < df.t[d[0]])
        r = train(frame, models=["rolling", "ridge"], order="t")
        self.assertTrue(all("metrics" in m for m in r["models"]))

    def test_classify(self):
        r = train(
            frame.assign(y=frame.x % 2),
            task="classification",
            models=["logistic", "svm", "knn", "forest"],
        )
        for m in r["models"]:
            self.assertEqual(len(m["confusion"]), 2)
            self.assertIn("AUC", m["metrics"])
        self.assertIn("supports", r["models"][1])

    def test_projection(self):
        r = train(
            frame,
            target="",
            task="unsupervised",
            models=["pca", "dbscan", "kmeans", "isolation"],
        )
        for m in r["models"]:
            self.assertEqual(len(m["projection"]), 100)

    def test_series(self):
        rng = np.random.default_rng(2)
        df = pd.DataFrame(
            dict(
                t=pd.date_range("2020-01-01", periods=60).repeat(5),
                asset=list("abcde") * 60,
                y=rng.random(300) + 3,
                x=rng.random(300),
            )
        )
        r = train(
            df,
            order="t",
            asset="asset",
            task="series",
            features=["x"],
            models=["series"],
        )
        m = r["models"][0]
        self.assertEqual(m["factors"][0]["observations"], 59)
        self.assertEqual(len(m["foldScores"]), 3)
        self.assertIn("acf", m)

    def test_univariate(self):
        y = np.random.default_rng(12).normal(size=len(frame)).cumsum()
        data = train(frame.assign(y=y), features=[], models=["arima"], order="t")
        self.assertIn("test", data["models"][0])
        with self.assertRaisesRegex(ValueError, "时间点"):
            train(frame.assign(t=frame.t // 2), models=["rolling"], order="t")

    def test_neural_layers(self):
        try:
            import torch
        except ImportError:
            self.skipTest("PyTorch not installed")
        self.assertTrue(torch.__version__)
        for task in ("regression", "classification"):
            result = train(
                frame.assign(y=frame.y % 2),
                task=task,
                models=["mlp", "cnn", "lstm"],
                order="t",
                hidden=8,
                epochs=2,
                optimizer="adam",
                lr=0.001,
            )
            for m in result["models"]:
                self.assertEqual(len(m["curve"]), 2)
                self.assertIn("gradients", m["layers"][0])
                if m["examples"]:
                    self.assertIn("transformed", m["examples"][0])

    def test_worker(self):
        old = jobs.ROOT
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            jobs.ROOT = root / ".seamind" / "ml-lab"
            try:
                from unittest.mock import patch

                with patch.dict(os.environ, {"USERPROFILE": tmp, "HOME": tmp}):

                    def send(op, **kw):
                        return jobs.dispatch(
                            dict(op=op, **kw),
                            {"data": frame},
                            (LAB / "jobs.py").read_text(encoding="utf-8"),
                        )

                    self.assertFalse(send("history")["items"])
                    modules = {
                        k: (LAB / (k + ".py")).read_text(encoding="utf-8")
                        for k in ["explore", "models", "neural", "series"]
                    }
                    run = send(
                        "start",
                        source=dict(name="data", kind="variable"),
                        config=dict(CFG, save=True),
                        actions=[],
                        modules=modules,
                    )["id"]
                    for _ in range(120):
                        s = send("status", id=run)
                        if s["state"] != "running":
                            break
                        time.sleep(0.25)
                    folder = jobs.ROOT / run
                    self.assertEqual(
                        s["state"],
                        "done",
                        (
                            s["message"],
                            (folder / "log.txt").read_text(
                                encoding="utf-8", errors="replace"
                            )[-600:],
                        ),
                    )
                    self.assertTrue((folder / "linear.joblib").exists())
                    self.assertFalse((folder / "input.parquet").exists())
                    self.assertTrue(
                        send("detail", id=run, index=0)["examples"][0]["transformed"]
                    )
                    second = send(
                        "start",
                        source=dict(name="data", kind="variable"),
                        config=dict(CFG, models=["forest"]),
                        actions=[],
                        modules=modules,
                    )["id"]
                    send("cancel", id=second)
                    for _ in range(60):
                        if send("status", id=second)["state"] != "running":
                            break
                        time.sleep(0.15)
                    self.assertEqual(send("status", id=second)["state"], "cancelled")
                    self.assertFalse((jobs.ROOT / second / "input.parquet").exists())
                    ns = {"data": frame}
                    exec(send("recipe", id=run), ns)
                    self.assertEqual(
                        ns["ml_results"]["version"], send("detail", id=run)["version"]
                    )
            finally:
                jobs.ROOT = old


if __name__ == "__main__":
    unittest.main()
