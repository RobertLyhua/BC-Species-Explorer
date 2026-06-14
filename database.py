import os, sqlite3
from pathlib import Path
from typing import Optional

_default = Path(__file__).parent / "data" / "occurrences.db"
DB_PATH = Path(os.environ.get("DB_PATH", _default))

def _connect():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=MEMORY")
    return conn

def init_db():
    conn = _connect()
    conn.execute("CREATE TABLE IF NOT EXISTS queries (id INTEGER PRIMARY KEY AUTOINCREMENT, species TEXT NOT NULL, year_start INTEGER, year_end INTEGER, total INTEGER DEFAULT 0, fetched_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, UNIQUE(species,year_start,year_end))")
    conn.execute("CREATE TABLE IF NOT EXISTS occurrences (id INTEGER PRIMARY KEY AUTOINCREMENT, query_id INTEGER NOT NULL, gbif_key INTEGER UNIQUE, species TEXT, latitude REAL, longitude REAL, year INTEGER, month INTEGER, country TEXT, state_province TEXT, locality TEXT, basis_of_record TEXT, dataset_name TEXT, gbif_url TEXT, vernacular_name TEXT)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_q ON occurrences(query_id)")
    # Migrate databases created before the vernacular_name column existed.
    try:
        conn.execute("ALTER TABLE occurrences ADD COLUMN vernacular_name TEXT")
    except sqlite3.OperationalError:
        pass
    conn.commit(); conn.close()

def get_cached(species, year_start, year_end):
    """Return {'records': [...], 'total': <gbif count>} or None if not cached."""
    conn = _connect()
    row = conn.execute("SELECT id, total FROM queries WHERE species=? AND year_start IS ? AND year_end IS ?", (species, year_start, year_end)).fetchone()
    if row is None:
        conn.close(); return None
    rows = conn.execute("SELECT * FROM occurrences WHERE query_id=?", (row["id"],)).fetchall()
    conn.close()
    return {"records": [dict(r) for r in rows], "total": row["total"] or 0}

def clear_history():
    """Remove all recent searches (and the cached occurrences behind them)."""
    conn = _connect()
    conn.execute("DELETE FROM occurrences")
    conn.execute("DELETE FROM queries")
    conn.commit(); conn.close()

def save_results(species, year_start, year_end, records, total):
    conn = _connect()
    conn.execute("INSERT INTO queries(species,year_start,year_end,total) VALUES(?,?,?,?) ON CONFLICT(species,year_start,year_end) DO UPDATE SET total=excluded.total,fetched_at=CURRENT_TIMESTAMP", (species, year_start, year_end, total))
    qid = conn.execute("SELECT id FROM queries WHERE species=? AND year_start IS ? AND year_end IS ?", (species, year_start, year_end)).fetchone()["id"]
    conn.execute("DELETE FROM occurrences WHERE query_id=?", (qid,))
    sql = "INSERT OR IGNORE INTO occurrences(query_id,gbif_key,species,latitude,longitude,year,month,country,state_province,locality,basis_of_record,dataset_name,gbif_url,vernacular_name) VALUES(:query_id,:gbif_key,:species,:latitude,:longitude,:year,:month,:country,:state_province,:locality,:basis_of_record,:dataset_name,:gbif_url,:vernacular_name)"
    conn.executemany(sql, [{**r, "query_id": qid} for r in records])
    conn.commit(); conn.close()
