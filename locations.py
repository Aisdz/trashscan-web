"""Website location directory backed exclusively by the cleaned 2GIS CSV."""

import csv
import math
from functools import lru_cache
from pathlib import Path


SOURCE = Path(__file__).resolve().parent / "almaty_recycling_2gis.csv"


def _number(value):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


@lru_cache(maxsize=1)
def _read_locations(modified, size):
    with SOURCE.open(encoding="utf-8-sig", newline="") as stream:
        rows = list(csv.DictReader(stream))
    points = []
    for row in rows:
        point_id = row["id"].strip()
        rubric = row.get("rubrics", "").strip()
        hours = row.get("hours", "").strip()
        points.append({
            "id": point_id,
            "name": row["name"].strip(),
            "address": row.get("address", "").strip() or None,
            "lat": _number(row["lat"]),
            "lon": _number(row["lon"]),
            "types": [value.strip() for value in row["waste_classes"].split(",") if value.strip()],
            "hours": None if hours.casefold() in ("", "нет данных", "nan", "null") else hours,
            "rating": _number(row.get("rating")),
            "reviews_count": _number(row.get("reviews_count")),
            "rubrics": rubric,
            "needs_review": not bool(rubric),
            "car_batteries": "Автомобильные аккумуляторы" in rubric,
            "url": f"https://2gis.kz/almaty/firm/{point_id}",
        })
    return points


def load_locations():
    stat = SOURCE.stat()
    return _read_locations(stat.st_mtime_ns, stat.st_size)
