from flask import Flask, jsonify, request, render_template
from database import init_db, get_cached, save_results, clear_history
from gbif_client import search_occurrences, suggest_species, DEFAULT_MAX_RECORDS

app = Flask(__name__)

@app.before_request
def setup():
    init_db()

@app.route("/")
def index():
    return render_template("index.html")

@app.route("/api/search")
def api_search():
    species = request.args.get("species", "").strip()
    if not species:
        return jsonify({"error": "Missing required parameter: species"}), 400

    year_start = _int(request.args.get("year_start"))
    year_end   = _int(request.args.get("year_end"))
    refresh    = request.args.get("refresh", "false").lower() == "true"

    max_records = _int(request.args.get("max_records"))
    if max_records is None:
        max_records = DEFAULT_MAX_RECORDS
    if max_records < 0:
        max_records = 0
    unlimited = (max_records == 0)

    if not refresh:
        cached = get_cached(species, year_start, year_end)
        if cached is not None:
            records      = cached["records"]
            stored_total = cached["total"] or len(records)
            # How many we'd need cached to satisfy this request without refetching.
            need = stored_total if unlimited else min(stored_total, max_records)
            if len(records) >= need:
                served = records if unlimited else records[:max_records]
                common = next((r.get("vernacular_name") for r in served if r.get("vernacular_name")), "")
                return jsonify({"source": "cache", "species": species, "common_name": common,
                                "total": stored_total, "records": served})

    result = search_occurrences(species, year_start=year_start, year_end=year_end,
                                max_records=max_records)
    if result["error"]:
        return jsonify({"error": result["error"]}), 502

    save_results(species, year_start, year_end, result["records"], result["total"])
    return jsonify({"source": "gbif", "species": species,
                    "common_name": result.get("common_name", ""),
                    "total": result["total"], "records": result["records"]})

@app.route("/api/suggest")
def api_suggest():
    q = request.args.get("q", "").strip()
    if len(q) < 2:
        return jsonify([])
    return jsonify(suggest_species(q))

@app.route("/api/history")
def api_history():
    from database import _connect
    conn = _connect()
    rows = conn.execute(
        "SELECT species, total, fetched_at FROM queries ORDER BY fetched_at DESC LIMIT 50"
    ).fetchall()
    conn.close()
    return jsonify([dict(r) for r in rows])

@app.route("/api/history/clear", methods=["POST"])
def api_history_clear():
    clear_history()
    return jsonify({"ok": True})

def _int(v):
    try: return int(v)
    except: return None

if __name__ == "__main__":
    app.run(debug=True, host="0.0.0.0", port=5000)
