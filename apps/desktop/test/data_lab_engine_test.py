"""Local engine checks. Run in a Python environment with duckdb and pandas."""

import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import duckdb
import pandas as pd

desktop = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(desktop / "src/terminal/data-lab"))
import explore  # noqa: E402


class DataLab(unittest.TestCase):
    def setUp(self):
        self.source = {"kind": "variable", "name": "df"}
        self.req = dict(
            source=self.source,
            actions=[],
            page=0,
            columnPage=0,
            mode="rows",
            scope="all",
        )
        self.df = pd.DataFrame({"id": range(3011), '总"值': [None, 3, 4] + [0] * 3008})
        explore.env = {"df": self.df}

    def run_query(self, **args):
        with duckdb.connect(":memory:", config={"threads": 2}) as db:
            return explore.explore(db, {**self.req, **args})

    def test_page_scope_and_sample(self):
        filtered = self.run_query(actions=[dict(op=">", field="id", value="3000")])
        self.assertEqual(filtered["total"], 10)
        self.assertEqual(filtered["rows"][0][0], 3001)
        page = self.run_query(page=1, scope="page", sort={"field": "id", "desc": True})
        self.assertEqual((page["total"], page["rows"][0][0]), (25, 2985))
        sample = self.run_query(scope="sample", sort={"field": "id", "desc": False})
        self.assertEqual(sample["total"], 2000)
        self.assertEqual(len(sample["rows"]), 25)
        self.assertEqual(sample["rows"], sorted(sample["rows"]))
        self.assertEqual(
            sample["rows"],
            self.run_query(scope="sample", sort={"field": "id", "desc": False})["rows"],
        )

    def test_special_names_and_cleaning(self):
        original = self.df.copy()
        field = '总"值'
        stats = self.run_query(mode="quality")["stats"][1]
        self.assertEqual(
            (stats["missing"], stats["median"], sum(stats["bins"])), (1, 0, 3010)
        )
        self.assertEqual(
            self.run_query(actions=[dict(field=field, op="outlier")])["total"], 2
        )
        self.assertEqual(
            self.run_query(actions=[dict(field=field, op="median")])["rows"][0][1], 0
        )
        self.assertTrue(self.df.equals(original))
        explore.env["df"] = pd.DataFrame({field: [" O'Brien ", None, "O'Brien"]})
        trimmed = dict(field=field, op="trim")
        result = self.run_query(
            actions=[trimmed, dict(op="=", field=field, value="O'Brien")]
        )
        self.assertEqual(result["total"], 2)
        self.assertEqual(
            self.run_query(actions=[trimmed], mode="quality")["duplicates"], 1
        )
        self.assertEqual(
            self.run_query(actions=[trimmed, dict(op="repeated", field="")])["total"], 2
        )
        self.assertEqual(
            self.run_query(actions=[trimmed, dict(op="dedup", field="")])["total"], 2
        )
        self.assertEqual(
            self.run_query(actions=[dict(op="=", field=field, value="' OR 1=1 --")])[
                "total"
            ],
            0,
        )

    def test_distribution_and_plots(self):
        self.assertAlmostEqual(self.run_query(mode="corr")["values"][0], 1)
        chart = dict(
            x='总"值',
            y="id",
            z="id",
            agg="avg",
            open="id",
            close="id",
            high="id",
            low="id",
            volume="id",
        )
        for kind in [
            "hist",
            "density",
            "bar",
            "line",
            "heat",
            "scatter",
            "box",
            "scatter3d",
            "surface",
            "candle",
        ]:
            with self.subTest(kind=kind):
                result = self.run_query(mode="plot", chart={**chart, "kind": kind})
                self.assertLessEqual(len(result["rows"]), 500)
                if kind in ("density", "hist"):
                    self.assertEqual(len(result["rows"]), 40)
                    self.assertEqual(sum(r[1] for r in result["rows"]), 3010)
                    self.assertEqual(result["rows"][2][1], 0)

    def test_file_sources(self):
        with tempfile.TemporaryDirectory() as folder:
            frame = pd.DataFrame({"id": [1, 2], "name": ["中文", "English"]})
            writers = {
                "csv": lambda p: frame.to_csv(p, index=False),
                "json": lambda p: frame.to_json(p, orient="records"),
            }
            if importlib.util.find_spec("pyarrow"):
                writers.update(parquet=frame.to_parquet, feather=frame.to_feather)
            if importlib.util.find_spec("openpyxl"):
                writers.update(xlsx=lambda p: frame.to_excel(p, index=False))
            for ext, save in writers.items():
                with self.subTest(ext=ext):
                    f = Path(folder) / ("O'Brien." + ext)
                    save(f)
                    src = dict(kind="file", name=f.stem, path=str(f))
                    self.assertEqual(self.run_query(source=src)["rows"][0], [1, "中文"])
                    self.assertEqual(
                        self.run_query(source=src, mode="compare")["total"], 2
                    )

    def test_embedded_driver(self):
        rust = (desktop / "src-tauri/src/system/python_lab.rs").read_text(
            encoding="utf-8"
        )
        driver = rust.split('const EMBEDDED_KERNEL_DRIVER: &str = r#"')[1].split('"#;')[
            0
        ]
        script = Path(explore.__file__).read_text(encoding="utf-8")
        code = f'exec({script!r}, {{"__name__":"__seamind_explorer__","env":globals(),"req":{self.req!r}}})'
        commands = [
            "import pandas as pd\ndf = pd.DataFrame(dict(a=range(50000)))",
            code,
            "print(len(df), 'source_data' in globals())",
        ]
        requests = "".join(
            json.dumps(dict(code=c, id=i)) + "\n" for i, c in enumerate(commands)
        )
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "driver.py"
            path.write_text(driver, encoding="utf-8")
            run = subprocess.run(
                [sys.executable, "-B", "-X", "utf8", str(path)],
                input=requests,
                cwd=folder,
                capture_output=True,
                encoding="utf-8",
                timeout=40,
                check=True,
            )
        responses = [
            json.loads(line) for line in run.stdout.splitlines() if line.startswith("{")
        ]
        for item in responses:
            self.assertTrue(item["ok"], item.get("error"))
        result = json.loads(responses[1]["stdout"])
        self.assertEqual(result["runtime"]["executable"], sys.executable)
        self.assertEqual(result["runtime"]["duckdb"], duckdb.__version__)
        self.assertEqual((result["total"], len(result["rows"])), (50000, 25))
        self.assertEqual(responses[2]["stdout"].strip(), "50000 False")


if __name__ == "__main__":
    unittest.main()
