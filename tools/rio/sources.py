"""Build-time IPP extracts. No service is contacted by the desktop client."""

from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
from time import sleep
from urllib.parse import urlencode
from urllib.request import urlopen

from pyproj import Transformer

CACHE = Path(os.environ.get("RIO_CACHE", Path.home() / ".cache/seamind-rio"))
CACHE.mkdir(exist_ok=True, parents=True)
OUT = Path(__file__).resolve().parents[2] / "apps/desktop/public/rio"
OUT.mkdir(exist_ok=True, parents=True)
X, Y = 683477, 7460687
# Local frame in metres. Positive x is east and positive z is south.
WEST, NORTH, SIZE = -2048, -5120, 10240
DEM = "https://tiles.arcgis.com/tiles/OlP4dGNtIcnD3RYf/arcgis/rest/services/Painel_de_Monitoramento_3D_Reviver_Centro__23032022__WEL/ImageServer"
CITY = "https://services5.arcgis.com/mgrvZxGU0bSJbVld/arcgis/rest/services/Quadras_Lotes_Edificacoes/FeatureServer/0"
IPP = "https://pgeo3.rio.rj.gov.br/arcgis/rest/services/"
WEB = Transformer.from_crs(31983, 3857, always_xy=True)
HALF = 20037508.342787
SPAN = 2 * HALF / 32768
SOURCES = {
    "buildings": (CITY, "FID,Tipo,ALTURA,BASE,TOPO,cod_projec", 0.65),
    "coast": (IPP + "Cartografia/Limites_administrativos/MapServer/0", "mun", 2),
    "forest": (
        IPP + "Meio_Ambiente/SIG_Floresta_2018/MapServer/0",
        "grupo,classe,sigla",
        4,
    ),
    "roads": (IPP + "CadLog/Trechos_Logradouros/MapServer/0", "hierarquia", 2),
}


def cached(name, url):
    path = CACHE / name
    if not path.exists():
        for attempt in range(5):
            try:
                with urlopen(url, timeout=55) as response:
                    data = response.read()
                if name.endswith(".json"):
                    obj = json.loads(data)
                    if "features" not in obj:
                        raise ValueError(str(obj)[:250])
                elif not data.startswith((b"CntZImage", b"Lerc2", b"II", b"MM")):
                    raise ValueError(str(data[:200]))
                path.write_bytes(data)
                break
            except Exception:
                if attempt == 4:
                    raise
                sleep(1 + 2**attempt)
    return path


def tiles():
    corners = [
        WEB.transform(X + x, Y - z)
        for x in (WEST, WEST + SIZE)
        for z in (NORTH, NORTH + SIZE)
    ]
    cols = [int((x + HALF) / SPAN) for x, y in corners]
    rows = [int((HALF - y) / SPAN) for x, y in corners]
    for j in range(min(rows), max(rows) + 1):
        for i in range(min(cols), max(cols) + 1):
            yield i, j


def tile(ij):
    i, j = ij
    return cached(f"{i}-{j}.lerc", f"{DEM}/tile/15/{j}/{i}")


def features(layer):
    base, fields, tolerance = SOURCES[layer]
    offset = 0
    while True:
        args = dict(
            where="1=1",
            inSR=31983,
            outSR=31983,
            outFields=fields,
            f="json",
            geometryType="esriGeometryEnvelope",
            spatialRel="esriSpatialRelIntersects",
            geometry=f"{X + WEST},{Y - NORTH - SIZE},{X + WEST + SIZE},{Y - NORTH}",
            resultOffset=offset,
            resultRecordCount=1500,
            geometryPrecision=2,
            maxAllowableOffset=tolerance,
        )
        if layer == "buildings":
            args.update(where="ALTURA >= 5 AND Shape__Area >= 40", orderByFields="FID")
        path = cached(f"{layer}-{offset}.json", base + "/query?" + urlencode(args))
        batch = json.loads(path.read_bytes())
        yield from batch["features"]
        offset += len(batch["features"])
        if not batch.get("exceededTransferLimit") or not batch["features"]:
            break


def far_dem():
    name = "Copernicus_DSM_COG_10_S23_00_W044_00_DEM"
    return cached(
        "dem.tif", f"https://copernicus-dem-30m.s3.amazonaws.com/{name}/{name}.tif"
    )


if __name__ == "__main__":

    def collect(name):
        print(name, sum(1 for _ in features(name)), flush=True)

    with ThreadPoolExecutor(6) as pool:
        tasks = [pool.submit(collect, name) for name in SOURCES]
        tasks.append(pool.submit(far_dem))
        tasks.extend(pool.submit(tile, ij) for ij in tiles())
    for task in tasks:
        if task.exception():
            print(task.exception())
    for task in tasks:
        task.result()
