"""Collecte Overture Places au Maroc avec rattachement aux limites communales."""

import argparse
import json
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import pyarrow.parquet as pq
from shapely import STRtree, from_wkb
from shapely.geometry import box, shape

from collecte_overture import CATEGORIES, FIELDS, RemoteParquet, candidate_groups, normalize


EXCLUDED_COMMUNES = {"006141010", "004421010"}


def load_communes(path):
    source = json.loads(path.read_text(encoding="utf-8"))
    if source.get("type") != "FeatureCollection":
        raise ValueError("Le GeoJSON doit être une FeatureCollection de communes")
    communes = {}
    for feature in source["features"]:
        if not feature["geometry"]:
            continue
        place = feature["properties"]
        code, name = place["code"], place["name"]
        if code in communes or not isinstance(name, str) or not name.strip():
            raise ValueError(f"Commune manquante ou dupliquée pour {code}")
        communes[code] = (name, shape(feature["geometry"]))
    if not EXCLUDED_COMMUNES.issubset(communes):
        raise ValueError("Le fichier communal doit contenir Casablanca et Rabat")
    return [(code, name, geom) for code, (name, geom) in communes.items()]


def select_groups(parquet, tree, bounds):
    for number in candidate_groups(parquet, bounds):
        metadata = parquet.metadata.row_group(number)
        stats = {metadata.column(i).path_in_schema: metadata.column(i).statistics for i in range(metadata.num_columns)}
        x, y = stats.get("bbox.xmin"), stats.get("bbox.ymin")
        if not x or not y or not x.has_min_max or not y.has_min_max:
            yield number
        elif tree.query(box(x.min, y.min, x.max, y.max), predicate="intersects").size:
            yield number


def process_group(source, parquet, number, communes, tree, collected_on):
    # Le cache contient le pied Parquet et un groupe ; il est réservé à ce lecteur.
    source.cache_group(parquet.metadata.row_group(number))
    table = parquet.read_row_group(number, columns=(*FIELDS, "geometry"))
    rows = []
    stats = Counter()
    for row in table.to_pylist():
        taxonomy = (row.get("taxonomy") or {}).get("primary")
        if taxonomy not in CATEGORIES or not row.get("geometry"):
            continue
        point = from_wkb(row["geometry"])
        if point.is_empty or point.geom_type != "Point":
            continue
        hits = tree.query(point, predicate="covered_by")
        if len(hits) == 0:
            continue
        if len(hits) > 1:
            stats["communes_multiples"] += 1
            continue
        code, city, _ = communes[int(hits[0])]
        if code in EXCLUDED_COMMUNES:
            stats["casablanca_rabat"] += 1
            continue
        row["bbox"] = {"xmin": point.x, "ymin": point.y}
        normalized = normalize(row, collected_on, city)
        if normalized:
            normalized["code_commune"] = code
            rows.append(normalized)
    return rows, stats


def collect(communes, collected_on, workers):
    polygons = [geom for _, _, geom in communes]
    bounds = (
        min(p.bounds[0] for p in polygons), min(p.bounds[1] for p in polygons),
        max(p.bounds[2] for p in polygons), max(p.bounds[3] for p in polygons),
    )
    tree = STRtree(polygons)
    with RemoteParquet() as source:
        parquet = pq.ParquetFile(source)
        numbers = list(select_groups(parquet, tree, bounds))
    print(f"{len(numbers)} groupes Parquet à explorer", flush=True)

    def read_batch(batch):
        with RemoteParquet() as local_source:
            local_parquet = pq.ParquetFile(local_source)
            return [process_group(local_source, local_parquet, number, communes, tree, collected_on) for number in batch]

    rows = {}
    stats = Counter()
    batches = [numbers[i::workers] for i in range(workers) if numbers[i::workers]]
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futures = [pool.submit(read_batch, batch) for batch in batches]
        for i, future in enumerate(as_completed(futures), 1):
            for group_rows, group_stats in future.result():
                rows.update((row["identifiant"], row) for row in group_rows)
                stats.update(group_stats)
            print(f"Lots lus : {i}/{len(futures)} · {len(rows)} fiches", flush=True)
    return sorted(rows.values(), key=lambda row: (row["ville"].casefold(), row["nom"].casefold())), stats


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("communes", type=Path, help="FeatureCollection GeoJSON nationale")
    parser.add_argument("output", type=Path, help="Sortie JSON")
    parser.add_argument("date_collecte", help="Date de collecte YYYY-MM-DD")
    parser.add_argument("--workers", type=int, choices=range(1, 9), default=6)
    args = parser.parse_args()
    communes = load_communes(args.communes)
    rows, stats = collect(communes, args.date_collecte, args.workers)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"{len(rows)} fiches dans {len({row['code_commune'] for row in rows})} communes")
    print(f"Éléments écartés avant normalisation : {dict(stats)}")


if __name__ == "__main__":
    main()
