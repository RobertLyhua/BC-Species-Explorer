/**
 * app.js
 * Front-end logic: Leaflet map, multi-species overlays with per-species
 * colours, autocomplete, collapsible per-species record lists, a user-set
 * max-records cap, and clearable search history.
 */

// ---------------------------------------------------------------------------
// Map setup
// ---------------------------------------------------------------------------

const map = L.map("map").setView([54.5, -126.0], 5); // centred on BC

L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  maxZoom: 18,
}).addTo(map);

// ---------------------------------------------------------------------------
// DOM refs
// ---------------------------------------------------------------------------

const speciesInput    = document.getElementById("species-input");
const yearStartInput  = document.getElementById("year-start");
const yearEndInput    = document.getElementById("year-end");
const maxRecordsInput = document.getElementById("max-records");
const searchBtn       = document.getElementById("search-btn");
const clearBtn        = document.getElementById("clear-btn");
const statusBar       = document.getElementById("status-bar");
const historyList     = document.getElementById("history-list");
const clearHistoryBtn = document.getElementById("clear-history");
const suggestList     = document.getElementById("suggest-list");
const speciesPanel    = document.getElementById("species-list");
const speciesCount    = document.getElementById("species-count");

// ---------------------------------------------------------------------------
// State — one entry per selected species
// ---------------------------------------------------------------------------

const PALETTE = [
  "#e53935", "#1e88e5", "#fb8c00", "#8e24aa", "#00897b",
  "#c0ca33", "#6d4c41", "#d81b60", "#3949ab", "#43a047",
];
let colorIdx = 0;

// name -> { color, common, total, records, layer, expanded }
const species = new Map();

// Common name captured from a dropdown selection, applied to the next search
let pendingCommon = "";

// ---------------------------------------------------------------------------
// Event listeners
// ---------------------------------------------------------------------------

searchBtn.addEventListener("click", runSearch);
clearBtn.addEventListener("click", clearAll);
clearHistoryBtn.addEventListener("click", clearHistory);

speciesInput.addEventListener("input", onSpeciesInput);
speciesInput.addEventListener("keydown", onSpeciesKeydown);
document.addEventListener("click", (e) => {
  if (!e.target.closest(".autocomplete")) closeSuggest();
});

document.addEventListener("DOMContentLoaded", () => {
  renderSpeciesPanel();
  loadHistory();
});

// ---------------------------------------------------------------------------
// Core search flow — each search ADDS / UPDATES a species layer
// ---------------------------------------------------------------------------

async function runSearch() {
  const name = speciesInput.value.trim();
  if (!name) {
    setStatus("Please enter a species name.", "warn");
    return;
  }

  const yearStart  = yearStartInput.value  || "";
  const yearEnd    = yearEndInput.value    || "";
  const maxRecords = maxRecordsInput.value;

  setStatus(`Searching “${name}”…`, "info");
  closeSuggest();

  const params = new URLSearchParams({ species: name });
  if (yearStart)             params.set("year_start", yearStart);
  if (yearEnd)               params.set("year_end",   yearEnd);
  if (maxRecords !== "")     params.set("max_records", maxRecords);

  let data;
  try {
    const res = await fetch(`/api/search?${params}`);
    data = await res.json();
  } catch (err) {
    setStatus(`Network error: ${err.message}`, "error");
    return;
  }

  if (data.error) {
    setStatus(`Error: ${data.error}`, "error");
    return;
  }

  const records = data.records || [];
  const common  = pendingCommon || data.common_name || "";
  pendingCommon = "";

  addOrUpdateSpecies(name, common, records, data.total || 0);

  const source = data.source === "cache" ? " (cached)" : " (live from GBIF)";
  setStatus(
    `${records.length.toLocaleString()} records for “${labelFor(name, common)}”${source}. ` +
    `GBIF total: ${(data.total || 0).toLocaleString()}.`,
    "ok"
  );

  loadHistory();
}

function labelFor(sci, common) {
  return common ? `${sci} — ${common}` : sci;
}

// ---------------------------------------------------------------------------
// Species layers
// ---------------------------------------------------------------------------

function addOrUpdateSpecies(name, common, records, total) {
  let entry = species.get(name);
  if (!entry) {
    entry = {
      color: PALETTE[colorIdx % PALETTE.length],
      common,
      total,
      records,
      layer: L.layerGroup().addTo(map),
      expanded: false, // records collapsed by default
    };
    colorIdx++;
    species.set(name, entry);
  } else {
    entry.records = records;
    entry.total   = total;
    if (common) entry.common = common;
  }

  drawSpecies(name);
  renderSpeciesPanel();
  fitAll();
}

function drawSpecies(name) {
  const entry = species.get(name);
  if (!entry) return;
  entry.layer.clearLayers();

  entry.records.forEach((rec) => {
    if (rec.latitude == null || rec.longitude == null) return;
    const marker = L.circleMarker([rec.latitude, rec.longitude], {
      radius: 5,
      color: entry.color,
      fillColor: entry.color,
      fillOpacity: 0.75,
      weight: 1,
    });
    marker.bindPopup(buildPopup(rec, name, entry));
    marker.addTo(entry.layer);
  });
}

function buildPopup(rec, name, entry) {
  const common = entry.common ? ` <span style="color:#666">(${entry.common})</span>` : "";
  return `
    <strong>${rec.species || name}</strong>${common}<br/>
    ${rec.locality || rec.state_province || ""}
    ${rec.year ? `&bull; ${rec.year}` : ""}<br/>
    <small>${rec.basis_of_record || ""}</small><br/>
    ${rec.dataset_name ? `<em>${rec.dataset_name}</em><br/>` : ""}
    <a href="${rec.gbif_url}" target="_blank" rel="noopener">View on GBIF ↗</a>
  `;
}

function removeSpecies(name) {
  const entry = species.get(name);
  if (entry) {
    map.removeLayer(entry.layer);
    species.delete(name);
  }
  renderSpeciesPanel();
  if (species.size) fitAll();
  setStatus(`Removed “${name}”.`, "info");
}

function fitAll() {
  const coords = [];
  species.forEach((entry) =>
    entry.records.forEach((r) => {
      if (r.latitude != null && r.longitude != null) coords.push([r.latitude, r.longitude]);
    })
  );
  if (coords.length) map.fitBounds(coords, { padding: [30, 30] });
}

// ---------------------------------------------------------------------------
// Selected-species panel — colour picker + collapsible record list
// ---------------------------------------------------------------------------

function renderSpeciesPanel() {
  speciesPanel.innerHTML = "";
  speciesCount.textContent = species.size;

  if (species.size === 0) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = "No species selected yet.";
    speciesPanel.appendChild(li);
    return;
  }

  species.forEach((entry, name) => {
    const shown = entry.records.filter((r) => r.latitude != null && r.longitude != null).length;

    const li = document.createElement("li");
    li.className = "sp";

    // --- header row ---
    const header = document.createElement("div");
    header.className = "sp-header";
    header.innerHTML = `
      <button class="arrow ${entry.expanded ? "open" : ""}" title="Show / hide records">▶</button>
      <input type="color" class="swatch" value="${entry.color}" title="Choose marker colour" />
      <div class="info">
        <div class="sci">${name}</div>
        ${entry.common ? `<div class="common">${entry.common}</div>` : ""}
        <div class="count">${shown.toLocaleString()} shown · ${(entry.total || 0).toLocaleString()} total</div>
      </div>
      <button class="remove" title="Remove from map">✕</button>
    `;

    const arrow    = header.querySelector(".arrow");
    const swatch   = header.querySelector(".swatch");
    const info     = header.querySelector(".info");
    const removeBt = header.querySelector(".remove");

    swatch.addEventListener("input", () => {
      entry.color = swatch.value;
      drawSpecies(name);
    });
    removeBt.addEventListener("click", (e) => { e.stopPropagation(); removeSpecies(name); });

    const toggle = () => { entry.expanded = !entry.expanded; renderSpeciesPanel(); };
    arrow.addEventListener("click", toggle);
    info.addEventListener("click", toggle);

    li.appendChild(header);

    // --- collapsible record list (built only when expanded) ---
    if (entry.expanded) {
      li.appendChild(buildRecordList(entry, name));
    }

    speciesPanel.appendChild(li);
  });
}

function buildRecordList(entry, name) {
  const ul = document.createElement("ul");
  ul.className = "records";

  if (entry.records.length === 0) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = "No records.";
    ul.appendChild(li);
    return ul;
  }

  entry.records.forEach((rec) => {
    const li = document.createElement("li");
    li.innerHTML = `
      <span class="meta">
        ${[rec.state_province, rec.locality].filter(Boolean).join(", ") || "—"}
        ${rec.year ? `&bull; ${rec.year}` : ""}
      </span>
      <a href="${rec.gbif_url}" target="_blank" rel="noopener">GBIF record</a>
    `;
    li.addEventListener("click", (ev) => {
      if (ev.target.tagName === "A") return;
      if (rec.latitude != null && rec.longitude != null) {
        map.setView([rec.latitude, rec.longitude], 10);
      }
    });
    ul.appendChild(li);
  });
  return ul;
}

// ---------------------------------------------------------------------------
// Species autocomplete (matches scientific OR common names)
// ---------------------------------------------------------------------------

let suggestItems = [];
let activeIdx    = -1;
let suggestTimer = null;

function onSpeciesInput() {
  const q = speciesInput.value.trim();
  clearTimeout(suggestTimer);
  if (q.length < 2) {
    closeSuggest();
    return;
  }
  suggestTimer = setTimeout(() => fetchSuggestions(q), 220);
}

async function fetchSuggestions(q) {
  let data;
  try {
    const res = await fetch(`/api/suggest?q=${encodeURIComponent(q)}`);
    data = await res.json();
  } catch {
    return;
  }
  if (speciesInput.value.trim() !== q) return; // stale
  renderSuggestions(data);
}

function renderSuggestions(items) {
  suggestItems = items || [];
  activeIdx = -1;
  suggestList.innerHTML = "";

  if (suggestItems.length === 0) {
    closeSuggest();
    return;
  }

  suggestItems.forEach((item, i) => {
    const li = document.createElement("li");
    li.innerHTML =
      `<span class="sci">${item.name}</span>` +
      (item.common ? `<span class="common">${item.common}</span>` : "");
    li.addEventListener("mousedown", (e) => {
      e.preventDefault();
      chooseSuggestion(i);
    });
    li.addEventListener("mouseenter", () => setActive(i));
    suggestList.appendChild(li);
  });

  suggestList.classList.add("open");
}

function onSpeciesKeydown(e) {
  const open = suggestList.classList.contains("open");

  if (open && e.key === "ArrowDown") {
    e.preventDefault();
    setActive((activeIdx + 1) % suggestItems.length);
  } else if (open && e.key === "ArrowUp") {
    e.preventDefault();
    setActive((activeIdx - 1 + suggestItems.length) % suggestItems.length);
  } else if (e.key === "Enter") {
    if (open && activeIdx >= 0) {
      e.preventDefault();
      chooseSuggestion(activeIdx);
    } else {
      runSearch();
    }
  } else if (e.key === "Escape") {
    closeSuggest();
  }
}

function setActive(i) {
  activeIdx = i;
  [...suggestList.children].forEach((li, idx) => li.classList.toggle("active", idx === i));
}

function chooseSuggestion(i) {
  speciesInput.value = suggestItems[i].name;
  pendingCommon = suggestItems[i].common || "";
  closeSuggest();
  runSearch();
}

function closeSuggest() {
  suggestList.classList.remove("open");
  suggestList.innerHTML = "";
  suggestItems = [];
  activeIdx = -1;
}

// ---------------------------------------------------------------------------
// Search history
// ---------------------------------------------------------------------------

async function loadHistory() {
  let data;
  try {
    const res = await fetch("/api/history");
    data = await res.json();
  } catch {
    return;
  }

  historyList.innerHTML = "";

  if (!data.length) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = "No recent searches.";
    historyList.appendChild(li);
    return;
  }

  data.slice(0, 10).forEach((item) => {
    const li = document.createElement("li");
    li.textContent = `${item.species} (${item.total})`;
    li.title = `Searched on ${item.fetched_at}`;
    li.addEventListener("click", () => {
      speciesInput.value = item.species;
      runSearch(); // adds (or refreshes) this species on the map
    });
    historyList.appendChild(li);
  });
}

async function clearHistory() {
  try {
    await fetch("/api/history/clear", { method: "POST" });
  } catch (err) {
    setStatus(`Could not clear history: ${err.message}`, "error");
    return;
  }
  loadHistory();
  setStatus("Recent searches cleared.", "info");
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function clearAll() {
  species.forEach((entry) => map.removeLayer(entry.layer));
  species.clear();
  colorIdx = 0;
  speciesInput.value = "";
  yearStartInput.value = "";
  yearEndInput.value = "";
  closeSuggest();
  renderSpeciesPanel();
  setStatus("Cleared. Enter a species name to begin.");
}

function setStatus(msg, level = "info") {
  statusBar.textContent = msg;
  statusBar.style.color = level === "error" ? "#c62828"
                        : level === "warn"  ? "#e65100"
                        : level === "ok"    ? "#2e7d32"
                        : "#555";
}
