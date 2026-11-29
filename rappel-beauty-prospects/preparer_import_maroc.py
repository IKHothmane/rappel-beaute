"""Prépare des lots d’import Prospects et maintient les clés des imports existants."""

import argparse
import csv
import io
import json
from collections import defaultdict
from pathlib import Path

from preparer_import_admin import HEADERS, excel_safe, folded, prepare, reserve_keys, source_key


BATCH_ROWS = 400
BATCH_BYTES = 1_500_000
EXCLUDED_CITIES = {"casablanca", "rabat"}


def write_json(path, data):
    with path.open("w", encoding="utf-8") as file:
        json.dump(data, file, ensure_ascii=False, indent=2)
        file.write("\n")


def group_by_city(rows):
    groups = defaultdict(list)
    for row in rows:
        city = row.get("ville")
        if isinstance(city, str) and city.strip() and folded(city.strip()) not in EXCLUDED_CITIES:
            city = city.strip()
            groups[city].append({**row, "ville": city})
    return groups


def format_csv_line(values):
    buffer = io.StringIO(newline="")
    csv.writer(buffer, delimiter=";").writerow(values)
    return buffer.getvalue()


def write_batches(output, rows):
    output.mkdir(parents=True, exist_ok=True)
    header = "\uFEFF" + format_csv_line(HEADERS)
    header_size = len(header.encode("utf-8"))
    manifest, lines = [], []
    count_bytes = header_size

    def save_batch():
        name = f"lot-{len(manifest) + 1:03}.csv"
        (output / name).write_bytes((header + "".join(lines)).encode("utf-8"))
        manifest.append({"fichier": name, "lignes": len(lines), "octets": count_bytes})

    for row in rows:
        line = format_csv_line(excel_safe(row[key]) for key in HEADERS)
        line_bytes = len(line.encode("utf-8"))
        if lines and (len(lines) >= BATCH_ROWS or count_bytes + line_bytes > BATCH_BYTES):
            save_batch()
            lines, count_bytes = [], header_size
        if count_bytes + line_bytes > BATCH_BYTES:
            raise ValueError("Une ligne dépasse la taille maximale d’un lot.")
        lines.append(line)
        count_bytes += line_bytes
    if lines:
        save_batch()
    return manifest


def consolidate(osm, overture, reserved):
    osm_groups, overture_groups = map(group_by_city, (osm, overture))
    csv_rows, residue, full, reports = [], [], [], []
    for city in sorted(osm_groups.keys() | overture_groups.keys(), key=folded):
        rows, manual, complete, report = prepare(osm_groups[city], overture_groups[city], city, reserved)
        reserved.update(map(source_key, rows))
        csv_rows.extend(rows)
        residue.extend(manual)
        full.extend(complete)
        reports.append(report)
    return csv_rows, residue, full, reports


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("osm", type=Path)
    parser.add_argument("overture", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--reserve-import", type=Path, action="append", required=True)
    args = parser.parse_args()
    osm = json.loads(args.osm.read_text(encoding="utf-8-sig"))
    overture = json.loads(args.overture.read_text(encoding="utf-8-sig"))
    rows, residue, full, cities = consolidate(osm, overture, reserve_keys(args.reserve_import))
    report = {
        "osm": len(osm), "overture": len(overture), "total": len(full),
        "csv": len(rows), "residu": len(residue),
        "non_attribuees": len(osm) + len(overture) - sum(city["osm"] + city["overture"] for city in cities),
        "communes": len(cities), "details_communes": cities,
    }
    args.output.mkdir(parents=True, exist_ok=True)
    report["lots"] = write_batches(args.output / "maroc_admin_lots", rows)
    write_json(args.output / "maroc_admin_residu.json", residue)
    write_json(args.output / "maroc_complet.json", full)
    write_json(args.output / "maroc_admin_manifest.json", report)
    print(json.dumps({key: value for key, value in report.items() if key != "details_communes"}, ensure_ascii=False))


if __name__ == "__main__":
    main()
