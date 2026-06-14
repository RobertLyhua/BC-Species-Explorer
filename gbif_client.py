"""gbif_client.py — GBIF Occurrence Search API wrapper."""

import os
import requests
from typing import Optional

GBIF_URL = "https://api.gbif.org/v1/occurrence/search"
GBIF_SUGGEST_URL = "https://api.gbif.org/v1/species/suggest"
GBIF_SEARCH_URL = "https://api.gbif.org/v1/species/search"

# GBIF Backbone Taxonomy — restrict name lookups to it to avoid duplicates
GBIF_BACKBONE = "d7dddbf4-2cf0-4f39-9b2a-bb099caae36c"

# Approximate bounding box for British Columbia
BC_LAT  = "48.2,60.0"
BC_LON  = "-139.1,-114.0"

# GBIF returns at most 300 occurrences per request; we paginate up to this cap.
PAGE_SIZE = 300
DEFAULT_MAX_RECORDS = int(os.environ.get("MAX_RECORDS", "10000"))
# GBIF rejects offsets beyond this, so it is the practical ceiling for "no limit".
GBIF_OFFSET_CEILING = 100000


def search_occurrences(species: str, year_start: Optional[int] = None,
                       year_end: Optional[int] = None,
                       max_records: Optional[int] = None):
    if max_records is None:
        max_records = DEFAULT_MAX_RECORDS
    # max_records == 0 means "no limit": page through everything GBIF will give us.
    limit_cap = GBIF_OFFSET_CEILING if max_records == 0 else max_records

    base = {
        "scientificName": species,
        "hasCoordinate": "true",
        "hasGeospatialIssue": "false",
        "decimalLatitude": BC_LAT,
        "decimalLongitude": BC_LON,
    }
    if year_start and year_end:
        base["year"] = f"{year_start},{year_end}"
    elif year_start:
        base["year"] = f"{year_start},{year_start}"
    elif year_end:
        base["year"] = f"1800,{year_end}"

    raw, total, offset = [], 0, 0
    try:
        while offset < limit_cap:
            params = {**base, "limit": min(PAGE_SIZE, limit_cap - offset), "offset": offset}
            r = requests.get(GBIF_URL, params=params, timeout=20)
            r.raise_for_status()
            data = r.json()
            total = data.get("count", total)
            batch = data.get("results", [])
            raw.extend(batch)
            offset += len(batch)
            if data.get("endOfRecords") or not batch:
                break
    except requests.exceptions.Timeout:
        if not raw:
            return {"records": [], "total": 0, "common_name": "", "error": "GBIF request timed out."}
    except Exception as e:
        if not raw:
            return {"records": [], "total": 0, "common_name": "", "error": str(e)}

    records = [_parse(row) for row in raw]
    # Species-level common name: first occurrence that carries a vernacular name,
    # otherwise fall back to a name lookup.
    common = next((r["vernacular_name"] for r in records if r["vernacular_name"]), "")
    if not common:
        common = _lookup_common(species)
        if common:
            for r in records:
                if not r["vernacular_name"]:
                    r["vernacular_name"] = common

    return {
        "records": records,
        "total": total,
        "common_name": common,
        "error": None,
    }


def suggest_species(q: str, limit: int = 8):
    """Autocomplete suggestions matching scientific OR common (vernacular) names.

    Uses the GBIF species full-text search, which indexes vernacular names, so a
    query like "Hummingbird" returns species such as Calypte anna (Anna's
    Hummingbird) that the plain suggest endpoint would miss.
    """
    try:
        r = requests.get(
            GBIF_SEARCH_URL,
            params={
                "q": q,
                "rank": "SPECIES",
                "highlight": "false",
                "datasetKey": GBIF_BACKBONE,
                "limit": 25,
            },
            timeout=8,
        )
        r.raise_for_status()
        rows = r.json().get("results", [])
    except Exception:
        return []

    seen, out = set(), []
    for row in rows:
        name = row.get("canonicalName") or row.get("scientificName")
        if not name or name in seen:
            continue
        seen.add(name)
        out.append({
            "name": name,
            "rank": row.get("rank", ""),
            "common": _best_vernacular(row),
        })
        if len(out) >= limit:
            break
    return out


def _best_vernacular(row: dict) -> str:
    """Pick an English vernacular name from a GBIF species record if available."""
    vs = row.get("vernacularNames") or []
    eng = [v.get("vernacularName") for v in vs
           if v.get("language") == "eng" and v.get("vernacularName")]
    if eng:
        return eng[0]
    for v in vs:
        if v.get("vernacularName"):
            return v["vernacularName"]
    return ""


def _lookup_common(species: str) -> str:
    """Best-effort common name for a scientific name via GBIF species search."""
    try:
        r = requests.get(
            GBIF_SEARCH_URL,
            params={"q": species, "rank": "SPECIES", "datasetKey": GBIF_BACKBONE, "limit": 5},
            timeout=8,
        )
        r.raise_for_status()
        for row in r.json().get("results", []):
            name = row.get("canonicalName") or row.get("scientificName") or ""
            if species.lower() in name.lower():
                v = _best_vernacular(row)
                if v:
                    return v
    except Exception:
        pass
    return ""


def _parse(raw: dict) -> dict:
    key = raw.get("key")
    return {
        "gbif_key":        key,
        "species":         raw.get("species") or raw.get("scientificName", "Unknown"),
        "latitude":        raw.get("decimalLatitude"),
        "longitude":       raw.get("decimalLongitude"),
        "year":            raw.get("year"),
        "month":           raw.get("month"),
        "country":         raw.get("countryCode", ""),
        "state_province":  raw.get("stateProvince", ""),
        "locality":        raw.get("locality", ""),
        "basis_of_record": raw.get("basisOfRecord", ""),
        "dataset_name":    raw.get("datasetName", ""),
        "gbif_url":        f"https://www.gbif.org/occurrence/{key}",
        "vernacular_name": raw.get("vernacularName", ""),
    }
