"""Prépare un import complet dans Prospects à partir des deux exports ouverts."""

import argparse
import csv
import json
import re
import unicodedata
from pathlib import Path
from urllib.parse import urlencode

from consolider import merge, qualify


HEADERS = ("name", "category", "city", "address", "phone", "email", "website", "notes")
CATEGORY_PREFIXES = {
    "barbier": "barber",
    "salon de coiffure": "hairdresser",
    "spa": "spa",
    "massage": "massage",
    "manucure": "nails",
    "hammam": "spa",
    "institut": "beauty",
    "centre medico-esthetique": "beauty",
    "cils": "beauty",
    "maquillage": "beauty",
    "epilation": "beauty",
    "soins": "beauty",
    "bronzage": "beauty",
    "bien-etre": "beauty",
}


def folded(value):
    return "".join(
        char for char in unicodedata.normalize("NFD", value)
        if not unicodedata.category(char).startswith("M")
    ).lower()


def name_key(name, city):
    return ("name", re.sub("[^a-z0-9]", "", folded(name)), re.sub("[^a-z0-9]", "", folded(city)))


def source_key(record):
    phone = record["phone"].removeprefix("'")
    return ("phone", phone) if phone else name_key(record["name"], record["city"])


def reserve_keys(paths):
    reserved = set()
    for path in paths:
        with path.open(encoding="utf-8-sig", newline="") as file:
            reserved.update(map(source_key, csv.DictReader(file, delimiter=";")))
    return reserved


def record_for(row, city, marker, status):
    category = next(
        (code for prefix, code in CATEGORY_PREFIXES.items()
         if folded(row["categorie"]).startswith(prefix)),
        "other",
    )
    search = " ".join(str(value) for value in (row["nom"], row.get("adresse"), city) if value)
    notes = [
        f"[RB-{marker}:{row['identifiant']}]",
        f"Catégorie source : {row['categorie']}",
        f"Tri : {status}",
    ]
    for field, label in (
        ("quartier", "Quartier"), ("whatsapp", "WhatsApp"), ("instagram", "Instagram"),
        ("facebook", "Facebook"), ("tiktok", "TikTok"), ("horaires", "Horaires"),
        ("services", "Services"), ("url_source", "Source"), ("attribution", "Attribution"),
    ):
        if row.get(field):
            notes.append(f"{label} : {row[field]}")
    if row.get("latitude") is not None and row.get("longitude") is not None:
        notes.append(f"GPS : {row['latitude']}, {row['longitude']}")
    notes.append("Google Maps : https://www.google.com/maps/search/?" + urlencode({"api": 1, "query": search}))
    phone = row.get("telephone") or ""
    phones = re.findall(r"\+212[5-8]\d{8}", phone)
    if phone and (not phones or len(phones) > 1):
        notes.append(f"Téléphone source : {phone}")
    return {
        "name": row["nom"],
        "category": category,
        "city": city,
        "address": row.get("adresse") or "",
        "phone": phones[0] if phones else "",
        "email": row.get("email") or "",
        "website": row.get("site_web") or "",
        "notes": "\n".join(notes),
    }


def prepare(osm, overture, city, reserved):
    all_source = [*osm, *overture]
    if not all_source or any(row.get("ville") != city for row in all_source):
        raise ValueError(f"Sources vides ou hors ville : {city}.")
    accepted, review, excluded = qualify(overture)
    consolidated, matches = merge(osm, accepted)
    review_ids = {row["identifiant"] for row, _ in review}
    complete = [
        (row, "Activité à vérifier" if row["identifiant"] in review_ids else "Retenu")
        for row in consolidated
    ] + [(row, "Écarté lors du tri initial, conservé dans la liste complète") for row, _ in excluded]
    identifiers = {row["identifiant"] for row, _ in complete}
    if len(identifiers) != len(complete):
        raise ValueError("Identifiants source dupliqués dans la liste complète.")
    marker = re.sub("[^A-Z0-9]", "", folded(city).upper()) or "MAROC"
    used = set(reserved)
    initial, postponed, residue = [], [], []
    for row, status in complete:
        record = record_for(row, city, marker, status)
        key = source_key(record)
        if key in used:
            postponed.append(record)
        else:
            used.add(key)
            initial.append(record)
    for record in postponed:
        if record["phone"]:
            record["notes"] += f"\nTéléphone source partagé : {record['phone']}"
            record["phone"] = ""
        fallback = name_key(record["name"], city)
        if fallback in used:
            residue.append(record)
        else:
            used.add(fallback)
            initial.append(record)
    if any(len(record["notes"]) > 2000 for record in initial + residue):
        raise ValueError("Les notes d’une fiche dépassent la limite administrative.")
    report = {
        "ville": city, "osm": len(osm), "overture": len(overture),
        "rapprochements": len(matches), "reintegrees": len(excluded),
        "total": len(complete), "csv": len(initial), "residu": len(residue),
    }
    full = [{**row, "statut_tri": status} for row, status in complete]
    return initial, residue, full, report


def excel_safe(value):
    return "'" + value if re.match(r"^[=+\-@\t\r]", value) else value


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("city")
    parser.add_argument("osm", type=Path)
    parser.add_argument("overture", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--reserve-import", type=Path, action="append", default=[])
    args = parser.parse_args()
    osm = json.loads(args.osm.read_text(encoding="utf-8-sig"))
    overture = json.loads(args.overture.read_text(encoding="utf-8-sig"))
    reserved = reserve_keys(args.reserve_import)
    csv_rows, residue, full, report = prepare(osm, overture, args.city, reserved)
    args.output.mkdir(exist_ok=True, parents=True)
    prefix = re.sub("[^a-z0-9]", "_", folded(args.city))
    with (args.output / f"{prefix}_admin.csv").open("w", encoding="utf-8-sig", newline="") as file:
        writer = csv.DictWriter(file, fieldnames=HEADERS, delimiter=";")
        writer.writeheader()
        writer.writerows({key: excel_safe(value) for key, value in row.items()} for row in csv_rows)
    for suffix, rows in (("admin_residu", residue), ("complet", full)):
        with (args.output / f"{prefix}_{suffix}.json").open("w", encoding="utf-8") as file:
            json.dump(rows, file, ensure_ascii=False, indent=2)
            file.write("\n")
    print(json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    main()
