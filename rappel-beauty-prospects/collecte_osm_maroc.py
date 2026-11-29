"""Attribue les fiches OSM aux communes du Maroc, hors Casablanca et Rabat."""

import argparse
import json
from collections import Counter, defaultdict
from datetime import date
from math import floor
from pathlib import Path

from collecte_osm import CREDIT, LICENSE, deduplicate, inside_ring, osm_candidates
from limites_communes import EXCLUDED_CODES


def grid_index(features):
    """Index à mailles de 0,1 degré, avec une entrée par polygone extérieur."""
    grid = defaultdict(list)
    for feature in features:
        props = feature["properties"]
        for polygon in feature["geometry"]["coordinates"]:
            xs, ys = zip(*polygon[0])
            bounds = (min(xs), min(ys), max(xs), max(ys))
            west, south, east, north = (floor(value * 10) for value in bounds)
            entry = (props["code"], props["name"], bounds, polygon)
            for x in range(west, east + 1):
                for y in range(south, north + 1):
                    grid[x, y].append(entry)
    return grid


def locate(grid, lon, lat):
    communes = {}
    for code, name, bounds, polygon in grid.get((floor(lon * 10), floor(lat * 10)), ()):
        west, south, east, north = bounds
        if not (west <= lon <= east and south <= lat <= north):
            continue
        if inside_ring(lon, lat, polygon[0]) and not any(inside_ring(lon, lat, hole) for hole in polygon[1:]):
            communes[code] = name
    return communes


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def collect(pbf, boundaries, output, collected_on):
    limits = json.loads(boundaries.read_text(encoding="utf-8"))
    features = limits["features"]
    grid = grid_index(features)
    by_commune = defaultdict(list)
    names = {}
    unassigned = []
    stats = Counter()

    for row in osm_candidates(pbf, collected_on):
        stats["objets_osm"] += 1
        communes = locate(grid, row["longitude"], row["latitude"])
        if len(communes) != 1:
            stats["objets_sans_commune_unique"] += 1
            if row["nom"]:
                unassigned.append({
                    **row,
                    "motif": "Plusieurs communes possibles" if communes else "Hors des polygones communaux disponibles",
                    "communes_possibles": [{"code": code, "nom": name} for code, name in sorted(communes.items())],
                })
            continue

        code, name = next(iter(communes.items()))
        if code in EXCLUDED_CODES:
            stats["objets_casablanca_rabat_ecartes"] += 1
        elif not row["nom"]:
            stats["objets_sans_nom_ecartes"] += 1
        else:
            row["ville"] = name
            names[code] = name
            by_commune[code].append(row)

    records, duplicates = [], []
    counts = []
    for code, rows in sorted(by_commune.items(), key=lambda pair: (names[pair[0]].casefold(), pair[0])):
        rows, matched = deduplicate(rows)
        counts.append({"code": code, "ville": names[code], "nombre": len(rows)})
        records.extend(sorted(rows, key=lambda row: (row["categorie"], row["nom"].casefold())))
        duplicates.extend(matched)

    metadata = {
        "source": "https://download.geofabrik.de/africa/morocco.html",
        "attribution": CREDIT,
        "licence": LICENSE,
        "source_limites": limits["source"],
        "communes_disponibles": len(features),
        "communes_hors_perimetre": sorted(EXCLUDED_CODES),
        "date_collecte": collected_on,
        **stats,
        "fiches_nommees_sans_commune_unique": len(unassigned),
        "doublons_exacts_rapproches": len(duplicates),
        "fiches_exportees": len(records),
        "communes_avec_fiches": len(counts),
        "avec_telephone": sum(bool(row["telephone"]) for row in records),
        "avec_email": sum(bool(row["email"]) for row in records),
        "avec_whatsapp": sum(bool(row["whatsapp"]) for row in records),
        "par_categorie": dict(sorted(Counter(row["categorie"] for row in records).items())),
        "par_commune": counts,
    }
    output.mkdir(parents=True, exist_ok=True)
    write_json(output / "prospects_maroc.json", records)
    write_json(output / "non_attribues.json", unassigned)
    write_json(output / "doublons.json", duplicates)
    write_json(output / "couverture.json", metadata)
    print(json.dumps({key: val for key, val in metadata.items() if key != "par_commune"}, ensure_ascii=False))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pbf", type=Path)
    parser.add_argument("boundaries", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("collected_on", nargs="?", default=date.today().isoformat())
    args = parser.parse_args()
    collect(args.pbf, args.boundaries, args.output, args.collected_on)
