"""CC0 skies and rock, retrieved once for the offline pack."""

from concurrent.futures import ThreadPoolExecutor
from hashlib import md5
import json
from urllib.request import Request, urlopen

from sources import OUT

FILES = {
    "kloofendal_48d_partly_cloudy_puresky": [("hdri", "1k", "hdr", "morning.hdr")],
    "kloppenheim_06_puresky": [("hdri", "1k", "hdr", "evening.hdr")],
    "rock_face_03": [
        ("Diffuse", "1k", "jpg", "rock.jpg"),
        ("nor_gl", "1k", "jpg", "rock-n.jpg"),
    ],
    "forest_ground_04": [("Diffuse", "1k", "jpg", "soil.jpg")],
}


def get(name):
    req = Request(
        "https://api.polyhaven.com/files/" + name,
        headers={"User-Agent": "Seamind Scene Builder/1"},
    )
    with urlopen(req, timeout=30) as response:
        options = json.load(response)
    for channel, size, ext, output in FILES[name]:
        entry = options[channel][size][ext]
        path = OUT / output
        if path.exists() and md5(path.read_bytes()).hexdigest() == entry["md5"]:
            continue
        with urlopen(entry["url"], timeout=90) as response:
            data = response.read()
        if md5(data).hexdigest() != entry["md5"]:
            raise ValueError(entry["url"])
        path.write_bytes(data)
        print(output, len(data))


if __name__ == "__main__":
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(get, FILES))
