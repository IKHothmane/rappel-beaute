"""Construit le GeoJSON national des communes à partir du jeu morocco-communes."""

import argparse
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import urlopen


REVISION = "4ec363333fea43e712820e20f59532bac5df0b07"
SOURCE = f"https://github.com/zkousama/morocco-communes/tree/{REVISION}/data/v1/geometry"
DOWNLOAD = f"https://raw.githubusercontent.com/zkousama/morocco-communes/{REVISION}/data/v1/geometry"
# Identifiants tels que livrés dans les géométries TopoJSON.
EXCLUDED_CODES = {"006141010", "004421010"}


def load_region(region):
    with urlopen(f"{DOWNLOAD}/{region:02d}.topojson", timeout=30) as response:
        topology = json.load(response)

    scale_x, scale_y = topology["transform"]["scale"]
    base_x, base_y = topology["transform"]["translate"]
    arcs = []
    for arc in topology["arcs"]:
        x, y = 0, 0
        points = []
        for dx, dy in arc:
            x, y = x + dx, y + dy
            points.append([x * scale_x + base_x, y * scale_y + base_y])
        arcs.append(points)

    def ring(indices):
        points = []
        for index in indices:
            arc = arcs[index] if index >= 0 else arcs[~index][::-1]
            if points and points[-1] != arc[0]:
                raise ValueError(f"Arc discontinu dans la région {region:02d}")
            points.extend(arc[1:] if points else arc)
        if len(points) < 4 or points[0] != points[-1]:
            raise ValueError(f"Anneau incomplet dans la région {region:02d}")
        return points

    return [
        {
            "type": "Feature",
            "properties": obj["properties"],
            "geometry": {
                "type": "MultiPolygon",
                "coordinates": [
                    [ring(indices) for indices in polygon]
                    for polygon in (obj["arcs"] if obj["type"] == "MultiPolygon" else [obj["arcs"]])
                ],
            },
        }
        for obj in topology["objects"]["communes"]["geometries"]
    ]


def generate(path):
    with ThreadPoolExecutor(max_workers=4) as pool:
        features = [feature for region in pool.map(load_region, range(1, 13)) for feature in region]
    codes = {feature["properties"]["code"] for feature in features}
    if len(features) != 1502 or len(codes) != 1502 or not EXCLUDED_CODES <= codes:
        raise ValueError("Couverture communale inattendue")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(
            {
                "type": "FeatureCollection",
                "source": SOURCE,
                "license": "ODbL",
                "attribution": "© OpenStreetMap contributors",
                "features": features,
            },
            ensure_ascii=False,
            separators=(",", ":"),
        ) + "\n",
        encoding="utf-8",
    )
    print(f"{len(features)} communes → {path}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    generate(parser.parse_args().output)
