# BC Species Occurrence Explorer

An interactive web map for exploring species occurrence records in **British
Columbia**, powered by live data from the [GBIF](https://www.gbif.org/)
Occurrence API. Search for a species by scientific or common name, plot every
recorded sighting on a map, and overlay multiple species at once — each in its
own colour.

## Features

- **Search by scientific or common name** — type-ahead autocomplete backed by
  GBIF's species index, so "Hummingbird" surfaces *Calypte anna* (Anna's
  Hummingbird) and friends.
- **Multi-species overlay** — every search adds a layer to the map instead of
  replacing the last one. Pick a custom marker colour per species.
- **Per-species record lists** — occurrences are grouped under each species and
  collapse/expand on demand; click a record to fly to it on the map.
- **Configurable result limit** — set how many records to fetch (default 300,
  `0` for no limit); the backend paginates GBIF transparently.
- **Year filtering** — narrow results to a start/end year range.
- **Local caching** — results are cached in SQLite so repeat searches are
  instant; an incomplete cache is automatically refreshed.
- **Search history** — recent searches are listed and one-click re-runnable,
  and can be cleared.

## Tech stack

- **Backend:** Python, [Flask](https://flask.palletsprojects.com/)
- **Frontend:** vanilla JS + [Leaflet](https://leafletjs.com/) (OpenStreetMap tiles)
- **Data source:** [GBIF REST API](https://techdocs.gbif.org/en/openapi/)
- **Storage:** SQLite (cache)
- **Deployment:** Docker / Docker Compose

## Running locally

### With Docker (recommended)

```bash
docker compose up --build
```

Then open <http://localhost:5000>.

### Without Docker

```bash
pip install -r requirements.txt
python app.py
```

## Configuration

Set via environment variables (e.g. in `docker-compose.yml`):

| Variable      | Default            | Description                                              |
|---------------|--------------------|----------------------------------------------------------|
| `MAX_RECORDS` | `10000`            | Server-side hard cap on records fetched per search.      |
| `DB_PATH`     | `data/occurrences.db` | Path to the SQLite cache database.                    |

The per-search **Max records** field in the UI overrides the request size
(`0` = no limit, bounded only by GBIF's offset ceiling).

## Project structure

```
.
├── app.py              # Flask app & API routes
├── gbif_client.py      # GBIF API wrapper (search, suggest, pagination)
├── database.py         # SQLite cache layer
├── templates/
│   └── index.html      # Single-page UI
├── static/
│   └── app.js          # Frontend logic (map, search, overlays)
├── requirements.txt
├── Dockerfile
└── docker-compose.yml
```

## API endpoints

| Method | Path                  | Description                                  |
|--------|-----------------------|----------------------------------------------|
| GET    | `/api/search`         | Search occurrences (`species`, `year_start`, `year_end`, `max_records`, `refresh`). |
| GET    | `/api/suggest`        | Autocomplete suggestions (`q`).              |
| GET    | `/api/history`        | Recent searches.                             |
| POST   | `/api/history/clear`  | Clear search history and cache.              |

## Data attribution

Occurrence data provided by the **Global Biodiversity Information Facility
(GBIF)**. Map tiles © OpenStreetMap contributors.

## License

[MIT](LICENSE)
