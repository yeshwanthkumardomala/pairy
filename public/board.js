/**
 * Pairy Board: a drag-and-drop widget layout (inspired by PhoneBox's visual editor).
 * Pages of resizable widgets on a 6-column grid, saved on the PC, with templates.
 * Every widget reads data Pairy really has; nothing is mocked.
 */
import { icon } from "./icons.js";
import { escapeHtml as esc } from "./dock.js";

const WEATHER = { 0: "Clear", 1: "Mostly clear", 2: "Partly cloudy", 3: "Cloudy", 45: "Fog", 48: "Fog", 51: "Drizzle", 53: "Drizzle", 55: "Drizzle",
  61: "Light rain", 63: "Rain", 65: "Heavy rain", 71: "Light snow", 73: "Snow", 75: "Heavy snow", 80: "Showers", 81: "Showers", 82: "Heavy showers", 95: "Thunderstorm", 96: "Thunderstorm", 99: "Thunderstorm" };
const ZONES = ["UTC", "Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Asia/Tokyo", "Asia/Shanghai", "Australia/Sydney", "Europe/London", "Europe/Berlin", "Europe/Istanbul", "America/New_York", "America/Chicago", "America/Los_Angeles", "America/Sao_Paulo"];

/** type → [group, name, description, default w, default h, config fields] */
export const CATALOG = {
  "clock": ["Time", "Clock", "Big local time", 2, 1],
  "date": ["Time", "Date", "Weekday and date", 2, 1],
  "world-clock": ["Time", "World clock", "Time in another city", 2, 1, ["zone", "label"]],
  "countdown": ["Time", "Countdown", "Days and hours until a moment", 2, 1, ["date", "label"]],
  "stopwatch": ["Time", "Stopwatch", "Start, stop, reset", 2, 1],
  "focus": ["Time", "Focus timer", "25-minute focus / 5-minute break", 2, 2],
  "label": ["Time", "Text label", "A heading or reminder", 2, 1, ["text"]],
  "pc-summary": ["PC", "PC summary", "CPU, RAM and network at a glance", 3, 1],
  "cpu": ["PC", "CPU", "Total CPU load", 2, 1],
  "cpu-cores": ["PC", "CPU cores", "Load per core", 3, 1],
  "memory": ["PC", "Memory", "RAM in use", 2, 1],
  "disks": ["PC", "Disks", "Space used per drive", 2, 2],
  "network": ["PC", "Network", "Download and upload speed", 2, 1],
  "uptime": ["PC", "Uptime", "Hours since start", 1, 1],
  "battery": ["PC", "Battery", "Laptop battery", 1, 1],
  "pc-info": ["PC", "PC info", "Name, CPU model, address", 2, 1],
  "weather": ["Weather", "Weather", "Now, with humidity and wind", 2, 1],
  "forecast": ["Weather", "Forecast", "Next three days", 3, 1],
  "ai-summary": ["AI coding", "AI status", "Active sessions and waiting prompts", 2, 1],
  "ai-sessions": ["AI coding", "AI sessions", "Claude Code and Codex sessions", 3, 2],
  "approvals": ["AI coding", "Approvals", "Allow or deny Claude Code prompts", 3, 2],
  "deck-button": ["Controls", "Macro button", "Runs one Control Deck macro", 1, 1, ["deck"]],
  "deck-grid": ["Controls", "All macros", "Every Control Deck macro", 3, 2],
  "quick-key": ["Controls", "Key combo", "Presses a key combination", 1, 1, ["combo", "label"]],
  "app": ["Controls", "App launcher", "Opens an app on the PC", 1, 1, ["app"]],
  "media": ["Controls", "Media keys", "Previous, play/pause, next", 2, 1],
  "now-playing": ["Controls", "Now playing", "Track and artwork", 3, 1],
  "volume": ["Controls", "Volume", "PC volume slider", 2, 1],
  "power": ["Controls", "Power", "Lock or sleep the PC", 1, 1, ["verb"]],
  "webhook": ["Automation", "Webhook value", "Latest value sent to a webhook", 1, 1, ["hook", "label"]],
  "webhook-feed": ["Automation", "Webhook feed", "All webhook values", 2, 2],
  "events": ["Automation", "Activity", "Recent notifications", 2, 2],
  "ha-entity": ["Automation", "Home Assistant", "State and toggle for one entity", 1, 1, ["entity"]],
  "github": ["Automation", "GitHub CI", "Latest workflow runs", 2, 2],
  "notes": ["Everyday", "Notes", "Shared notes saved on the PC", 3, 2],
  "checklist": ["Everyday", "Checklist", "Shared to-do list", 2, 2],
  "radio": ["Everyday", "Radio", "Internet radio stations", 2, 2],
};

const T = (type, w, h, config = {}) => ({ type, w: w ?? CATALOG[type][3], h: h ?? CATALOG[type][4], config });
export const TEMPLATES = {
  desk: ["Desk", [{ name: "Desk", widgets: [T("clock"), T("date"), T("weather"), T("pc-summary", 3), T("now-playing", 3), T("media"), T("volume"), T("ai-summary"), T("focus"), T("checklist")] }]],
  developer: ["Developer", [{ name: "Code", widgets: [T("ai-summary"), T("approvals", 4), T("ai-sessions", 4, 2), T("github", 2, 2), T("quick-key", 1, 1, { combo: "ctrl+s", label: "Save" }), T("quick-key", 1, 1, { combo: "ctrl+shift+p", label: "Commands" }), T("cpu"), T("memory"), T("focus", 2, 1)] }]],
  monitor: ["Monitor", [{ name: "PC", widgets: [T("cpu", 2), T("memory", 2), T("network", 2), T("cpu-cores", 6), T("disks", 2, 2), T("pc-info", 2), T("uptime"), T("battery"), T("events", 2, 2)] }]],
  media: ["Media", [{ name: "Media", widgets: [T("now-playing", 4), T("clock"), T("media", 3), T("volume", 3), T("radio", 3, 2), T("deck-grid", 3, 2)] }]],
  home: ["Home & automation", [{ name: "Home", widgets: [T("clock"), T("weather"), T("forecast", 2), T("webhook-feed", 2, 2), T("events", 2, 2), T("notes", 2, 2)] }]],
};

const fmtTokens = (n) => n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n || 0);
const ago = (t) => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? `${s}s` : s < 3600 ? `${Math.round(s / 60)}m` : `${Math.round(s / 3600)}h`; };
const bar = (pct) => `<span class="hub-bar"><i style="width:${Math.max(0, Math.min(100, pct || 0))}%"></i></span>`;
const mmss = (ms) => `${String(Math.floor(ms / 60000)).padStart(2, "0")}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
const uid = () => `w-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function createBoard({ api, notify }) {
  let board = null, page = 0, editing = false, root = null, timer = null, clockTimer = null;
  const data = { stamp: {} };
  const local = new Map(); // per-widget client state (timers)
  const radio = new Audio(); radio.preload = "none"; let radioName = "";

  const needs = (...types) => board?.pages[page]?.widgets.some(w => types.includes(w.type));
  const stale = (key, ms) => !data.stamp[key] || Date.now() - data.stamp[key] > ms;
  async function load(key, ms, path) { if (!stale(key, ms)) return; data.stamp[key] = Date.now(); try { data[key] = await api(path); } catch { data.stamp[key] = 0; } }

  async function refreshData(force = false) {
    if (force) data.stamp = {};
    const jobs = [load("overview", 2500, "/api/hub/overview")];
    if (needs("weather", "forecast")) jobs.push(load("weather", 600_000, "/api/hub/weather"));
    if (needs("ai-sessions", "approvals")) jobs.push(load("ai", 3500, "/api/hub/ai"));
    if (needs("deck-button", "deck-grid")) jobs.push(load("deck", 30_000, "/api/hub/deck"));
    if (needs("notes", "checklist", "radio")) jobs.push(load("notes", 15_000, "/api/hub/notes"));
    if (needs("ha-entity")) jobs.push(load("ha", 5000, "/api/hub/ha/states"));
    if (needs("github")) jobs.push(load("github", 120_000, "/api/hub/github"));
    if (needs("now-playing")) jobs.push(load("nowplaying", 2500, "/api/nowplaying"));
    if (needs("volume")) jobs.push(load("levels", 10_000, "/api/levels"));
    await Promise.all(jobs);
  }

  /* ------------------------------------------------------------ widget renderers */
  function body(w) {
    const o = data.overview, pc = o?.pc, c = w.config || {};
    const wait = `<p class="bw-muted">Loading…</p>`;
    const now = new Date();
    switch (w.type) {
      case "clock": return `<div class="bw-center"><strong class="bw-xl" data-live="clock">${now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</strong></div>`;
      case "date": return `<div class="bw-center"><strong class="bw-l">${now.toLocaleDateString([], { weekday: "long" })}</strong><span class="bw-muted">${now.toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" })}</span></div>`;
      case "world-clock": {
        let t = "—"; try { t = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", timeZone: c.zone || "UTC" }); } catch { /* bad zone */ }
        return `<div class="bw-center"><strong class="bw-l" data-live="zone">${t}</strong><span class="bw-muted">${esc(c.label || (c.zone || "UTC").split("/").pop().replace(/_/g, " "))}</span></div>`;
      }
      case "countdown": {
        const target = Date.parse(c.date || ""); if (!target) return `<p class="bw-muted">Set a date in edit mode.</p>`;
        const left = target - now; const d = Math.floor(Math.abs(left) / 864e5), h = Math.floor(Math.abs(left) % 864e5 / 36e5);
        return `<div class="bw-center"><strong class="bw-l">${left < 0 ? "+" : ""}${d}d ${h}h</strong><span class="bw-muted">${esc(c.label || new Date(target).toLocaleDateString())}</span></div>`;
      }
      case "stopwatch": { const s = local.get(w.id) || { start: 0, acc: 0 }; const ms = s.acc + (s.start ? Date.now() - s.start : 0);
        return `<div class="bw-center"><strong class="bw-l" data-live="stopwatch">${mmss(ms)}.${Math.floor(ms / 100) % 10}</strong><div class="bw-actions"><button type="button" data-act="sw-toggle">${s.start ? "Stop" : "Start"}</button><button type="button" data-act="sw-reset">Reset</button></div></div>`; }
      case "focus": { const s = local.get(w.id) || { end: 0, mode: "focus" }; const left = Math.max(0, s.end - Date.now());
        return `<div class="bw-center"><strong class="bw-xl" data-live="focus">${left ? mmss(left) : "25:00"}</strong><span class="bw-muted">${left ? (s.mode === "focus" ? "Focus" : "Break") : "Ready"}</span><div class="bw-actions"><button type="button" data-act="focus-25">Focus</button><button type="button" data-act="focus-5">Break</button><button type="button" data-act="focus-stop">Stop</button></div></div>`; }
      case "label": return `<div class="bw-center"><strong class="bw-l">${esc(c.text || "Label")}</strong></div>`;
      case "pc-summary": return pc ? `<div class="bw-stats"><div><span>CPU</span><b>${pc.cpu ?? "–"}%</b>${bar(pc.cpu)}</div><div><span>RAM</span><b>${pc.memory.usedPct}%</b>${bar(pc.memory.usedPct)}</div><div><span>Net</span><b>${pc.network ? `↓${pc.network.downKbps}` : "–"}</b><small>${pc.network ? `↑${pc.network.upKbps} KB/s` : ""}</small></div></div>` : wait;
      case "cpu": return pc ? `<div class="bw-metric"><span>CPU</span><strong class="bw-l">${pc.cpu ?? "–"}%</strong>${bar(pc.cpu)}</div>` : wait;
      case "cpu-cores": return pc ? `<div class="bw-cores">${pc.perCore.slice(0, 64).map(v => `<i style="--h:${v}%" title="${v}%"></i>`).join("")}</div>` : wait;
      case "memory": return pc ? `<div class="bw-metric"><span>Memory · ${pc.memory.usedGb}/${pc.memory.totalGb} GB</span><strong class="bw-l">${pc.memory.usedPct}%</strong>${bar(pc.memory.usedPct)}</div>` : wait;
      case "disks": return pc ? pc.disks.map(d => `<div class="hub-row"><span>${esc(d.name)}</span>${bar(d.usedPct)}<b>${d.usedPct}%</b></div>`).join("") || `<p class="bw-muted">No drives</p>` : wait;
      case "network": return pc ? `<div class="bw-metric"><span>Network KB/s</span><strong class="bw-l">${pc.network ? `↓${pc.network.downKbps} ↑${pc.network.upKbps}` : "–"}</strong></div>` : wait;
      case "uptime": return pc ? `<div class="bw-metric"><span>Uptime</span><strong class="bw-l">${pc.uptimeHours}h</strong></div>` : wait;
      case "battery": return pc ? `<div class="bw-metric"><span>Battery</span><strong class="bw-l">${pc.battery != null ? `${pc.battery}%${pc.charging ? "⚡" : ""}` : "—"}</strong></div>` : wait;
      case "pc-info": return pc ? `<div class="bw-metric"><strong>${esc(pc.hostName)}</strong><span>${esc(pc.cpuModel)} · ${pc.cores} threads</span><span>${esc(pc.addresses.join(" · "))}</span></div>` : wait;
      case "weather": { const x = data.weather; if (!x) return wait; if (!x.configured) return `<p class="bw-muted">Set your city in Hub → Settings.</p>`;
        return `<div class="hub-weather"><strong>${Math.round(x.current.temperature_2m)}°</strong><span>${WEATHER[x.current.weather_code] || ""}<br><small>${esc(x.city)} · ${x.current.relative_humidity_2m}% · ${Math.round(x.current.wind_speed_10m)} km/h</small></span></div>`; }
      case "forecast": { const x = data.weather; if (!x) return wait; if (!x.configured) return `<p class="bw-muted">Set your city in Hub → Settings.</p>`;
        return `<div class="hub-forecast">${x.daily.time.slice(1, 4).map((t, i) => `<span>${new Date(t).toLocaleDateString([], { weekday: "short" })}<b>${Math.round(x.daily.temperature_2m_max[i + 1])}° / ${Math.round(x.daily.temperature_2m_min[i + 1])}°</b><small>${WEATHER[x.daily.weather_code[i + 1]] || ""}</small></span>`).join("")}</div>`; }
      case "ai-summary": return o ? `<div class="bw-stats"><div><span>Active</span><b>${o.ai.active}</b></div><div><span>Sessions</span><b>${o.ai.total}</b></div><div><span>Waiting</span><b class="${o.approvals ? "hub-alert" : ""}">${o.approvals}</b></div></div>` : wait;
      case "ai-sessions": { const a = data.ai; if (!a) return wait; const n = Math.max(1, w.h * 2);
        return a.sessions.length ? a.sessions.slice(0, n).map(s => `<div class="hub-row"><span class="hub-chip" data-state="${s.state}">${s.state}</span><span>${esc(s.project || s.tool)}</span><b>${fmtTokens(s.tokens)}</b><small>${ago(s.lastActivity)}</small></div>`).join("") : `<p class="bw-muted">No Claude Code or Codex sessions yet.</p>`; }
      case "approvals": { const a = data.ai; if (!a) return wait;
        return a.approvals.length ? a.approvals.map(p => `<div class="bw-approval"><div><b>${esc(p.tool)}</b> <small>${esc(p.project)}</small><code>${esc(p.detail)}</code></div><div class="bw-actions"><button type="button" data-act="decide" data-id="${p.id}" data-decision="deny">Deny</button><button type="button" class="bw-primary" data-act="decide" data-id="${p.id}" data-decision="allow">Allow</button></div></div>`).join("") : `<p class="bw-muted">Nothing waiting. Prompts appear here and as a pop-up.</p>`; }
      case "deck-button": { const b = data.deck?.buttons.find(x => x.id === c.deck); if (!data.deck) return wait;
        return b ? `<button type="button" class="bw-tap" data-act="run" data-id="${esc(b.id)}" style="--deck:${esc(b.color)}"><strong>${esc(b.label)}</strong></button>` : `<p class="bw-muted">Pick a macro in edit mode.</p>`; }
      case "deck-grid": return data.deck ? `<div class="bw-deck">${data.deck.buttons.map(b => `<button type="button" data-act="run" data-id="${esc(b.id)}" style="--deck:${esc(b.color)}">${esc(b.label)}</button>`).join("")}</div>` : wait;
      case "quick-key": return c.combo ? `<button type="button" class="bw-tap" data-act="key" data-combo="${esc(c.combo)}"><strong>${esc(c.label || c.combo)}</strong><small>${esc(c.label ? c.combo : "")}</small></button>` : `<p class="bw-muted">Set a combo in edit mode.</p>`;
      case "app": return c.app ? `<button type="button" class="bw-tap bw-app" data-act="launch" data-id="${esc(c.app)}"><img src="/api/apps/icon?v=3&amp;id=${esc(encodeURIComponent(c.app))}" alt="" width="40" height="40"><small>${esc(c.name || "App")}</small></button>` : `<p class="bw-muted">Pick an app in edit mode.</p>`;
      case "media": return `<div class="bw-media"><button type="button" data-act="ctl" data-verb="media-previous" aria-label="Previous">${icon("previous")}</button><button type="button" class="bw-primary" data-act="ctl" data-verb="media-play-pause" aria-label="Play or pause">${icon(data.nowplaying?.nowPlaying?.playing ? "pause" : "play")}</button><button type="button" data-act="ctl" data-verb="media-next" aria-label="Next">${icon("next")}</button></div>`;
      case "now-playing": { const n = data.nowplaying?.nowPlaying; if (!data.nowplaying) return wait; if (!n?.title) return `<p class="bw-muted">Nothing playing on the PC.</p>`;
        return `<div class="bw-np">${n.artwork?.startsWith("data:image/") ? `<img src="${esc(n.artwork)}" alt="">` : `<span class="bw-np__art">${icon("music")}</span>`}<div><strong>${esc(n.title)}</strong><span class="bw-muted">${esc(n.artist || "")}</span></div><button type="button" data-act="ctl" data-verb="media-play-pause" aria-label="Play or pause">${icon(n.playing ? "pause" : "play")}</button></div>`; }
      case "volume": { const v = data.levels?.volume; const pct = v == null ? 50 : Math.round(v <= 1 ? v * 100 : v);
        return `<div class="bw-metric"><span>Volume <b data-live="vol">${v == null ? "" : pct + "%"}</b></span><input type="range" min="0" max="100" value="${pct}" data-act="volume" aria-label="PC volume"></div>`; }
      case "power": { const verb = c.verb === "sleep" ? "sleep" : "lock"; return `<button type="button" class="bw-tap" data-act="power" data-verb="${verb}">${icon(verb === "sleep" ? "moon" : "lock")}<small>${verb === "sleep" ? "Sleep (tap twice)" : "Lock PC"}</small></button>`; }
      case "webhook": { const h = o?.webhooks.find(x => x.name === c.hook); return `<div class="bw-metric"><span>${esc(c.label || c.hook || "Webhook")}</span><strong class="bw-l">${h ? esc(h.value ?? h.text ?? "") : "—"}</strong>${h ? `<small>${ago(h.at)} ago</small>` : ""}</div>`; }
      case "webhook-feed": return o ? (o.webhooks.length ? o.webhooks.slice().reverse().map(h => `<div class="hub-row"><span>${esc(h.name)}</span><b>${esc(h.value ?? h.text ?? "")}</b><small>${ago(h.at)}</small></div>`).join("") : `<p class="bw-muted">No webhook values yet.</p>`) : wait;
      case "events": return o ? (o.events.length ? o.events.slice().reverse().map(e => `<div class="hub-row"><span>${esc(e.title)}</span><small>${ago(e.at)}</small></div>`).join("") : `<p class="bw-muted">Nothing yet.</p>`) : wait;
      case "ha-entity": { const e = data.ha?.entities.find(x => x.id === c.entity); if (!data.ha) return wait; if (!data.ha.configured) return `<p class="bw-muted">Connect Home Assistant in Hub → Automation.</p>`;
        return e ? `<button type="button" class="bw-tap" data-act="ha" data-id="${esc(e.id)}" data-on="${e.state === "on"}"><strong>${esc(e.state)}${esc(e.unit || "")}</strong><small>${esc(e.name)}</small></button>` : `<p class="bw-muted">Pick an entity in edit mode.</p>`; }
      case "github": { const g = data.github; if (!g) return wait;
        return g.repos.length ? g.repos.filter(r => !c.repo || r.repo === c.repo).map(r => `<div class="hub-row"><span>${esc(r.repo)}</span>${r.error ? `<small>${esc(r.error)}</small>` : `<span class="hub-chip" data-state="${esc(r.conclusion || r.status)}">${esc(r.conclusion || r.status)}</span>`}</div>`).join("") : `<p class="bw-muted">Add repositories in Hub → Settings.</p>`; }
      case "notes": return data.notes ? `<textarea class="bw-notes" data-act="notes" maxlength="20000" placeholder="Shared notes, saved on your PC">${esc(data.notes.notes.text)}</textarea>` : wait;
      case "checklist": { if (!data.notes) return wait; const list = data.notes.notes.checklist;
        return `${list.map((i, n) => `<label class="hub-check"><input type="checkbox" data-act="check" data-n="${n}" ${i.done ? "checked" : ""}><span>${esc(i.text)}</span></label>`).join("") || `<p class="bw-muted">Nothing to do.</p>`}<form class="bw-inline" data-act="check-add"><input name="text" placeholder="Add item" maxlength="200" required><button type="submit">${icon("plus")}</button></form>`; }
      case "radio": return data.notes ? data.notes.radio.stations.map((s, n) => `<div class="hub-row"><span>${esc(s.name)}</span><button type="button" class="bw-small" data-act="radio" data-n="${n}">${radioName === s.name && !radio.paused ? "Stop" : "Play"}</button></div>`).join("") : wait;
    }
    return "";
  }
  const STATEFUL = new Set(["notes", "checklist", "volume"]); // don't clobber while the user is typing or dragging

  /* ------------------------------------------------------------ layout */
  function widgetHtml(w, i) {
    const meta = CATALOG[w.type];
    return `<article class="bw" data-i="${i}" data-type="${w.type}" style="grid-column:span ${w.w};grid-row:span ${w.h}">
      ${editing ? `<div class="bw-edit"><span class="bw-grip" data-drag="${i}" title="Drag to move">⠿ ${esc(meta[1])}</span>
        <button type="button" data-ed="left" aria-label="Move earlier">‹</button><button type="button" data-ed="right" aria-label="Move later">›</button>
        <button type="button" data-ed="w-" aria-label="Narrower">W−</button><button type="button" data-ed="w+" aria-label="Wider">W+</button>
        <button type="button" data-ed="h-" aria-label="Shorter">H−</button><button type="button" data-ed="h+" aria-label="Taller">H+</button>
        ${meta[5] ? `<button type="button" data-ed="config" aria-label="Widget settings">${icon("sliders")}</button>` : ""}
        <button type="button" data-ed="remove" aria-label="Remove widget">${icon("close")}</button></div>` : ""}
      <div class="bw-body">${body(w)}</div></article>`;
  }
  function paint() {
    if (!root) return;
    const p = board.pages[page];
    root.innerHTML = `<div class="board-bar"><div class="board-pages" role="tablist">${board.pages.map((pg, i) => `<button type="button" role="tab" data-page="${i}" aria-selected="${i === page}">${esc(pg.name)}</button>`).join("")}
        ${editing ? `<button type="button" data-ed="page-add" aria-label="Add page">${icon("plus")}</button>` : ""}</div>
      <div class="board-tools">${editing ? `<button type="button" class="button" data-ed="add">${icon("plus")} Widget</button><button type="button" class="button" data-ed="templates">Templates</button>` : ""}
        <button type="button" class="button ${editing ? "button--primary" : ""}" data-ed="toggle">${editing ? "Done" : "Edit board"}</button></div></div>
      ${editing ? `<div class="board-pagebar"><input data-ed="page-name" value="${esc(p.name)}" maxlength="30" aria-label="Page name"><button type="button" class="button" data-ed="page-del" ${board.pages.length < 2 ? "disabled" : ""}>Delete page</button></div>` : ""}
      <div class="board-grid ${editing ? "is-editing" : ""}">${p.widgets.map(widgetHtml).join("") || `<p class="hub-empty board-empty">This page is empty. Tap <b>Edit board</b>, then <b>+ Widget</b>.</p>`}</div>
      <div class="board-panel" hidden></div>`;
  }
  function refreshBodies() {
    if (!root || editing) return;
    root.querySelectorAll(".bw").forEach(el => {
      const w = board.pages[page].widgets[el.dataset.i]; if (!w) return;
      if (STATEFUL.has(w.type) && el.contains(document.activeElement)) return;
      const html = body(w); const b = el.querySelector(".bw-body");
      if (b.dataset.html !== html) { b.innerHTML = html; b.dataset.html = html; }
    });
  }
  function tick() {
    if (!root) return;
    root.querySelectorAll(".bw").forEach(el => {
      const w = board.pages[page].widgets[el.dataset.i]; if (!w) return;
      if (["clock", "world-clock", "stopwatch", "focus"].includes(w.type)) {
        if (w.type === "focus") { const s = local.get(w.id); if (s?.end && s.end <= Date.now()) { local.delete(w.id); navigator.vibrate?.([200, 100, 200]); notify(s.mode === "focus" ? "Focus done · take a break" : "Break over"); } }
        if (w.type === "stopwatch" && !local.get(w.id)?.start) return;
        el.querySelector(".bw-body").innerHTML = body(w);
      }
    });
  }

  const save = async () => { board = (await api("/api/hub/board", { method: "PUT", body: JSON.stringify(board) })).board; };
  const act = (fn) => async (...a) => { try { await fn(...a); } catch (error) { notify(error.message || "Something went wrong", true); } };

  /* ------------------------------------------------------------ add / configure panel */
  async function configFields(type, c = {}) {
    const fields = CATALOG[type][5] || [];
    const parts = [];
    for (const f of fields) {
      if (f === "zone") parts.push(`<label>Time zone<select name="zone">${ZONES.map(z => `<option ${z === c.zone ? "selected" : ""}>${z}</option>`).join("")}</select></label>`);
      else if (f === "date") parts.push(`<label>Date and time<input name="date" type="datetime-local" value="${esc(c.date || "")}"></label>`);
      else if (f === "deck") { const d = await api("/api/hub/deck"); parts.push(`<label>Macro<select name="deck">${d.buttons.map(b => `<option value="${esc(b.id)}" ${b.id === c.deck ? "selected" : ""}>${esc(b.label)}</option>`).join("")}</select></label>`); }
      else if (f === "app") { const { apps } = await api("/api/apps/installed"); parts.push(`<label>App<select name="app">${apps.slice(0, 400).map(a => `<option value="${esc(a.id)}" data-name="${esc(a.name)}" ${a.id === c.app ? "selected" : ""}>${esc(a.name)}</option>`).join("")}</select></label>`); }
      else if (f === "entity") { const h = await api("/api/hub/ha/states").catch(() => ({ entities: [] })); parts.push(`<label>Entity<select name="entity">${h.entities.map(e => `<option value="${esc(e.id)}" ${e.id === c.entity ? "selected" : ""}>${esc(e.name)}</option>`).join("")}</select></label>`); }
      else if (f === "verb") parts.push(`<label>Action<select name="verb"><option value="lock">Lock</option><option value="sleep" ${c.verb === "sleep" ? "selected" : ""}>Sleep</option></select></label>`);
      else if (f === "combo") parts.push(`<label>Key combo<input name="combo" value="${esc(c.combo || "")}" placeholder="ctrl+shift+t" maxlength="40" required></label>`);
      else if (f === "hook") parts.push(`<label>Webhook name<input name="hook" value="${esc(c.hook || "")}" placeholder="build" maxlength="40" required></label>`);
      else parts.push(`<label>${f === "text" ? "Text" : "Label (optional)"}<input name="${f}" value="${esc(c[f] || "")}" maxlength="80"></label>`);
    }
    return parts.join("");
  }
  function readConfig(form, type) {
    const c = {};
    for (const f of CATALOG[type][5] || []) { const el = form.elements[f]; if (el && el.value !== "") c[f] = el.value; }
    if (c.app) c.name = form.elements.app.selectedOptions[0]?.dataset.name || "";
    return c;
  }
  function panel(html) { const pnl = root.querySelector(".board-panel"); pnl.innerHTML = `<div class="board-panel__card"><button type="button" class="icon-button board-panel__close" data-ed="panel-close" aria-label="Close">${icon("close")}</button>${html}</div>`; pnl.hidden = false; return pnl; }
  function showCatalog() {
    const groups = {};
    for (const [type, [g, name, desc]] of Object.entries(CATALOG)) (groups[g] ||= []).push(`<button type="button" class="board-cat__item" data-add="${type}"><strong>${esc(name)}</strong><small>${esc(desc)}</small></button>`);
    panel(`<h3>Add a widget</h3>${Object.entries(groups).map(([g, items]) => `<p class="eyebrow">${esc(g.toUpperCase())}</p><div class="board-cat">${items.join("")}</div>`).join("")}`);
  }
  async function showConfig(type, index = -1) {
    const w = index >= 0 ? board.pages[page].widgets[index] : null;
    const pnl = panel(`<h3>${esc(CATALOG[type][1])}</h3><form class="hub-form board-config">${await configFields(type, w?.config)}<div class="hub-form__actions"><button type="submit" class="button button--primary">${w ? "Save" : "Add widget"}</button></div></form>`);
    pnl.querySelector("form").addEventListener("submit", act(async (e) => {
      e.preventDefault();
      const config = readConfig(e.target, type);
      if (w) w.config = config; else board.pages[page].widgets.push({ id: uid(), type, w: CATALOG[type][3], h: CATALOG[type][4], config });
      await save(); paint(); refreshData(true).then(refreshBodies);
    }));
  }
  function showTemplates() {
    const pnl = panel(`<h3>Templates</h3><p class="hub-note">Replaces this board. Your macros, notes and settings are kept.</p><div class="board-cat">${Object.entries(TEMPLATES).map(([k, [name, pages]]) => `<button type="button" class="board-cat__item" data-tpl="${k}"><strong>${esc(name)}</strong><small>${pages[0].widgets.length} widgets</small></button>`).join("")}</div>`);
    pnl.querySelectorAll("[data-tpl]").forEach(b => b.addEventListener("click", act(async () => {
      board = { pages: structuredClone(TEMPLATES[b.dataset.tpl][1]).map(p => ({ ...p, widgets: p.widgets.map(w => ({ id: uid(), ...w })) })) };
      page = 0; await save(); paint(); notify(`${TEMPLATES[b.dataset.tpl][0]} board applied`);
    })));
  }

  /* ------------------------------------------------------------ events */
  let dragFrom = null, sleepArmed = 0, volTimer = null, notesTimer = null;
  function bind() {
    root.addEventListener("click", act(async (e) => {
      const t = e.target.closest("[data-page],[data-ed],[data-add],[data-act]"); if (!t) return;
      const art = t.closest(".bw"); const i = art ? Number(art.dataset.i) : -1; const widgets = board.pages[page].widgets; const w = widgets[i];
      if (t.dataset.page !== undefined) { page = Number(t.dataset.page); paint(); refreshData().then(refreshBodies); return; }
      if (t.dataset.add) { const type = t.dataset.add; if (CATALOG[type][5]) return showConfig(type); widgets.push({ id: uid(), type, w: CATALOG[type][3], h: CATALOG[type][4], config: {} }); await save(); paint(); refreshData(true).then(refreshBodies); return; }
      const ed = t.dataset.ed;
      if (ed) {
        if (ed === "toggle") { editing = !editing; paint(); if (!editing) refreshData().then(refreshBodies); return; }
        if (ed === "add") return showCatalog();
        if (ed === "templates") return showTemplates();
        if (ed === "panel-close") { root.querySelector(".board-panel").hidden = true; return; }
        if (ed === "page-add") { board.pages.push({ name: `Page ${board.pages.length + 1}`, widgets: [] }); page = board.pages.length - 1; await save(); paint(); return; }
        if (ed === "page-del") { board.pages.splice(page, 1); page = Math.max(0, page - 1); await save(); paint(); return; }
        if (ed === "page-name") return;
        if (!w) return;
        if (ed === "remove") widgets.splice(i, 1);
        else if (ed === "left" && i > 0) [widgets[i - 1], widgets[i]] = [widgets[i], widgets[i - 1]];
        else if (ed === "right" && i < widgets.length - 1) [widgets[i + 1], widgets[i]] = [widgets[i], widgets[i + 1]];
        else if (ed === "w-") w.w = Math.max(1, w.w - 1); else if (ed === "w+") w.w = Math.min(6, w.w + 1);
        else if (ed === "h-") w.h = Math.max(1, w.h - 1); else if (ed === "h+") w.h = Math.min(4, w.h + 1);
        else if (ed === "config") return showConfig(w.type, i);
        paint(); await save(); return;
      }
      if (editing) return;
      switch (t.dataset.act) {
        case "run": t.classList.add("is-running"); try { await api("/api/hub/deck/run", { method: "POST", body: JSON.stringify({ id: t.dataset.id }) }); } finally { t.classList.remove("is-running"); } return;
        case "key": await api("/api/hub/keys", { method: "POST", body: JSON.stringify({ combo: t.dataset.combo }) }); notify(`Pressed ${t.dataset.combo}`); return;
        case "launch": await api("/api/apps/launch", { method: "POST", body: JSON.stringify({ id: t.dataset.id }) }); notify("Opening on your PC"); return;
        case "ctl": await api("/api/control", { method: "POST", body: JSON.stringify({ verb: t.dataset.verb }) }); data.stamp.nowplaying = 0; setTimeout(() => refreshData().then(refreshBodies), 500); return;
        case "power": if (t.dataset.verb === "sleep" && Date.now() - sleepArmed > 3000) { sleepArmed = Date.now(); notify("Tap again to put the PC to sleep"); return; }
          await api("/api/control", { method: "POST", body: JSON.stringify({ verb: t.dataset.verb }) }); notify(t.dataset.verb === "sleep" ? "PC going to sleep" : "PC locked"); return;
        case "decide": await api(`/api/hub/approvals/${t.dataset.id}`, { method: "POST", body: JSON.stringify({ decision: t.dataset.decision }) }); data.stamp.ai = 0; refreshData().then(refreshBodies); return;
        case "ha": await api("/api/hub/ha/toggle", { method: "POST", body: JSON.stringify({ entity: t.dataset.id }) }); data.stamp.ha = 0; setTimeout(() => refreshData().then(refreshBodies), 700); return;
        case "radio": { const s = data.notes.radio.stations[t.dataset.n];
          if (radioName === s.name && !radio.paused) { radio.pause(); radio.removeAttribute("src"); radioName = ""; } else { radio.src = s.url; radioName = s.name; radio.play().catch(() => notify("This stream could not start", true)); }
          refreshBodies(); return; }
        case "sw-toggle": { const s = local.get(w.id) || { start: 0, acc: 0 }; if (s.start) { s.acc += Date.now() - s.start; s.start = 0; } else s.start = Date.now(); local.set(w.id, s); art.querySelector(".bw-body").innerHTML = body(w); return; }
        case "sw-reset": local.delete(w.id); art.querySelector(".bw-body").innerHTML = body(w); return;
        case "focus-25": case "focus-5": local.set(w.id, { end: Date.now() + (t.dataset.act === "focus-25" ? 25 : 5) * 60_000, mode: t.dataset.act === "focus-25" ? "focus" : "break" }); art.querySelector(".bw-body").innerHTML = body(w); return;
        case "focus-stop": local.delete(w.id); art.querySelector(".bw-body").innerHTML = body(w); return;
      }
    }));
    root.addEventListener("change", act(async (e) => {
      const t = e.target;
      if (t.dataset.ed === "page-name") { board.pages[page].name = t.value.trim() || board.pages[page].name; await save(); paint(); return; }
      if (t.dataset.act === "check") { data.notes.notes.checklist[t.dataset.n].done = t.checked; await api("/api/hub/notes", { method: "PUT", body: JSON.stringify({ notes: data.notes.notes }) }); }
    }));
    root.addEventListener("input", (e) => {
      const t = e.target;
      if (t.dataset.act === "volume") { const lab = t.closest(".bw").querySelector("[data-live=vol]"); if (lab) lab.textContent = `${t.value}%`; clearTimeout(volTimer); volTimer = setTimeout(act(async () => { await api("/api/control", { method: "POST", body: JSON.stringify({ verb: "volume-set", value: Number(t.value) }) }); data.stamp.levels = 0; }), 150); }
      if (t.dataset.act === "notes") { clearTimeout(notesTimer); notesTimer = setTimeout(act(async () => { data.notes.notes.text = t.value; await api("/api/hub/notes", { method: "PUT", body: JSON.stringify({ notes: data.notes.notes }) }); }), 700); }
    });
    root.addEventListener("submit", act(async (e) => {
      if (e.target.dataset.act !== "check-add") return;
      e.preventDefault(); data.notes.notes.checklist.push({ text: e.target.text.value.trim(), done: false });
      await api("/api/hub/notes", { method: "PUT", body: JSON.stringify({ notes: data.notes.notes }) }); refreshBodies();
    }));
    // Drag and drop (touch and mouse): grab the ⠿ handle, drop onto another widget.
    root.addEventListener("pointerdown", (e) => {
      const g = e.target.closest("[data-drag]"); if (!g) return;
      e.preventDefault(); dragFrom = Number(g.dataset.drag); g.closest(".bw").classList.add("is-dragging");
      g.setPointerCapture?.(e.pointerId);
    });
    root.addEventListener("pointermove", (e) => {
      if (dragFrom === null) return;
      root.querySelectorAll(".bw.is-target").forEach(x => x.classList.remove("is-target"));
      document.elementFromPoint(e.clientX, e.clientY)?.closest(".bw")?.classList.add("is-target");
    });
    root.addEventListener("pointerup", act(async (e) => {
      if (dragFrom === null) return;
      const target = document.elementFromPoint(e.clientX, e.clientY)?.closest(".bw");
      const from = dragFrom; dragFrom = null;
      root.querySelectorAll(".is-dragging,.is-target").forEach(x => x.classList.remove("is-dragging", "is-target"));
      if (!target) return;
      const to = Number(target.dataset.i); if (to === from) return;
      const widgets = board.pages[page].widgets; const [moved] = widgets.splice(from, 1); widgets.splice(to, 0, moved);
      paint(); await save();
    }));
  }

  return {
    async mount(container) {
      root = container;
      const r = await api("/api/hub/board");
      board = r.board || { pages: structuredClone(TEMPLATES.desk[1]).map(p => ({ ...p, widgets: p.widgets.map(w => ({ id: uid(), ...w })) })) };
      page = Math.min(page, board.pages.length - 1);
      paint(); bind();
      await refreshData(true); refreshBodies();
      timer = setInterval(() => refreshData().then(refreshBodies).catch(() => {}), 2500);
      clockTimer = setInterval(tick, 1000);
    },
    unmount() { clearInterval(timer); clearInterval(clockTimer); root = null; editing = false; },
  };
}
