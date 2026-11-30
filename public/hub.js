/**
 * Pairy Hub (phone side): dashboard, AI sessions + Allow/Deny prompts, Control Deck,
 * automation (webhooks, Home Assistant, GitHub CI), tools (notes, checklist, focus timer,
 * radio, weather) and the idle dock screen.
 */
import { icon } from "./icons.js";
import { escapeHtml as esc } from "./dock.js";
import { createBoard } from "./board.js";

const TABS = [["board", "Board", "grid"], ["overview", "Overview", "monitor"], ["ai", "AI", "keyboard"], ["deck", "Deck", "keys"],
  ["voice", "Tara", "mic"], ["automation", "Automation", "wifi"], ["tools", "Tools", "edit"], ["settings", "Settings", "sliders"]];
const WEATHER = { 0: "Clear", 1: "Mostly clear", 2: "Partly cloudy", 3: "Cloudy", 45: "Fog", 48: "Fog", 51: "Drizzle", 53: "Drizzle", 55: "Drizzle",
  61: "Light rain", 63: "Rain", 65: "Heavy rain", 71: "Light snow", 73: "Snow", 75: "Heavy snow", 80: "Showers", 81: "Showers", 82: "Heavy showers", 95: "Thunderstorm", 96: "Thunderstorm", 99: "Thunderstorm" };
const ago = (t) => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : `${Math.round(s / 3600)}h ago`; };
const bar = (pct) => `<span class="hub-bar"><i style="width:${Math.max(0, Math.min(100, pct || 0))}%"></i></span>`;
const fmtTokens = (n) => n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n || 0);
const STEP_HELP = "One step per line:\nkeys ctrl+shift+esc\nlaunch Spotify\nlink https://github.com\ncontrol media-play-pause\ncontrol volume-set 40\ntext Hello from Pairy\nwait 500";

export function createHub({ api, notify, isPaired = () => true }) {
  const el = (html) => { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstElementChild; };
  const dialog = el(`<dialog id="hub" class="sheet hub" aria-labelledby="hub-title">
    <div class="sheet-handle"></div>
    <div class="sheet__heading"><div><p class="eyebrow">EVERYTHING FROM YOUR PC</p><h2 id="hub-title">Pairy Hub</h2></div>
      <button class="icon-button" type="button" data-hub-close aria-label="Close hub">${icon("close")}</button></div>
    <nav class="hub-tabs" role="tablist">${TABS.map(([id, label, ic], i) => `<button type="button" role="tab" data-tab="${id}" aria-selected="${i === 0}">${icon(ic)}<span>${label}</span></button>`).join("")}</nav>
    <div class="hub-body" id="hub-body" role="tabpanel"></div></dialog>`);
  const approvalDialog = el(`<dialog id="hub-approval" class="sheet hub-approval" aria-labelledby="hub-approval-title">
    <div class="sheet__heading"><div><p class="eyebrow" id="hub-approval-source">CLAUDE CODE</p><h2 id="hub-approval-title">Allow this?</h2></div></div>
    <div class="hub-approval__body"><p id="hub-approval-project"></p><pre id="hub-approval-detail"></pre></div>
    <div class="hub-approval__actions"><button type="button" class="button" data-decide="deny">Deny</button><button type="button" class="button button--primary" data-decide="allow">Allow</button></div></dialog>`);
  const idle = el(`<div id="idle-screen" class="idle-screen" hidden role="button" tabindex="0" aria-label="Tap to return to the dock">
    <div class="idle-clock"><strong id="idle-time">--:--</strong><span id="idle-date"></span></div>
    <div class="idle-cards" id="idle-cards"></div><p class="idle-hint">Tap anywhere to return</p></div>`);
  document.body.append(dialog, approvalDialog, idle);
  const body = dialog.querySelector("#hub-body");
  const board = createBoard({ api, notify });
  let tab = "board", timer = null, lastOverview = null, deckEditing = false, apps = null;
  const radio = new Audio(); radio.preload = "none"; let radioName = "";
  let focus = { endsAt: 0, mode: "focus", interval: null };
  let voiceStop = () => {};

  /* ------------------------------------------------------------ navigation */
  dialog.querySelector("[data-hub-close]").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => { clearInterval(timer); timer = null; board.unmount(); voiceStop(); });
  dialog.querySelector(".hub-tabs").addEventListener("click", (e) => {
    const b = e.target.closest("[data-tab]"); if (!b) return;
    tab = b.dataset.tab; deckEditing = false;
    dialog.querySelectorAll("[data-tab]").forEach(t => t.setAttribute("aria-selected", String(t === b)));
    render();
  });
  function open(which) {
    if (which) tab = which;
    dialog.querySelectorAll("[data-tab]").forEach(t => t.setAttribute("aria-selected", String(t.dataset.tab === tab)));
    if (!dialog.open) dialog.showModal();
    render();
  }
  async function render() {
    clearInterval(timer); timer = null; board.unmount(); voiceStop(); body.scrollTop = 0;
    try {
      if (tab === "board") { body.innerHTML = '<div class="board"></div>'; await board.mount(body.firstElementChild); }
      else if (tab === "overview") { await renderOverview(); timer = setInterval(() => renderOverview().catch(() => {}), 3000); }
      else if (tab === "ai") { await renderAi(); timer = setInterval(() => renderAi().catch(() => {}), 4000); }
      else if (tab === "deck") await renderDeck();
      else if (tab === "voice") await renderVoice();
      else if (tab === "automation") await renderAutomation();
      else if (tab === "tools") await renderTools();
      else if (tab === "settings") await renderSettings();
    } catch (error) { body.innerHTML = `<p class="hub-empty">${esc(error.message || "Could not load this section.")}</p>`; }
  }
  const act = (fn) => async (...a) => { try { await fn(...a); } catch (error) { notify(error.message || "Something went wrong", true); } };

  /* ------------------------------------------------------------ overview */
  async function renderOverview() {
    const [o, w] = await Promise.all([api("/api/hub/overview"), api("/api/hub/weather").catch(() => ({ configured: false }))]);
    lastOverview = { ...o, weather: w };
    if (tab !== "overview" || !dialog.open) return;
    const pc = o.pc;
    const disks = pc.disks.map(d => `<div class="hub-row"><span>${esc(d.name)} · ${d.totalGb} GB</span>${bar(d.usedPct)}<b>${d.usedPct}%</b></div>`).join("");
    const cores = pc.perCore.slice(0, 32).map(c => `<i style="--h:${c}%"></i>`).join("");
    body.innerHTML = `<div class="hub-grid">
      <section class="hub-card hub-card--wide"><h3>${esc(pc.hostName)} <small>${esc(pc.cpuModel)}</small></h3>
        <div class="hub-big"><div><span>CPU</span><strong>${pc.cpu ?? "–"}%</strong>${bar(pc.cpu)}</div>
        <div><span>Memory</span><strong>${pc.memory.usedPct}%</strong>${bar(pc.memory.usedPct)}<small>${pc.memory.usedGb} / ${pc.memory.totalGb} GB</small></div>
        <div><span>Network</span><strong>${pc.network ? `↓${pc.network.downKbps}` : "–"}</strong><small>${pc.network ? `↑${pc.network.upKbps} KB/s` : "KB/s"}</small></div>
        <div><span>Uptime</span><strong>${pc.uptimeHours}h</strong><small>${pc.battery != null ? `Battery ${pc.battery}%${pc.charging ? " ⚡" : ""}` : esc(pc.addresses[0] || "")}</small></div></div>
        <div class="hub-cores" aria-label="CPU cores">${cores}</div></section>
      <section class="hub-card"><h3>Disks</h3>${disks || '<p class="hub-empty">No disk data</p>'}</section>
      <section class="hub-card"><h3>Weather</h3>${weatherHtml(w)}</section>
      <section class="hub-card hub-tap" data-go="ai"><h3>AI coding</h3><div class="hub-big"><div><span>Active</span><strong>${o.ai.active}</strong></div><div><span>Sessions</span><strong>${o.ai.total}</strong></div><div><span>Waiting on you</span><strong class="${o.approvals ? "hub-alert" : ""}">${o.approvals}</strong></div></div></section>
      <section class="hub-card"><h3>Live values</h3>${o.webhooks.length ? o.webhooks.slice(-6).map(h => `<div class="hub-row"><span>${esc(h.name)}</span><b>${esc(h.value ?? h.text ?? "")}</b><small>${ago(h.at)}</small></div>`).join("") : '<p class="hub-empty">Send values to a webhook from Automation.</p>'}</section>
      <section class="hub-card"><h3>Recent</h3>${o.events.length ? o.events.slice().reverse().slice(0, 6).map(e => `<div class="hub-row"><span>${esc(e.title)}</span><small>${ago(e.at)}</small></div>`).join("") : '<p class="hub-empty">Nothing yet.</p>'}</section>
    </div>`;
    body.querySelector("[data-go]")?.addEventListener("click", () => open("ai"));
  }
  function weatherHtml(w) {
    if (!w?.configured) return `<p class="hub-empty">Set your city in Settings.</p>`;
    const c = w.current, d = w.daily;
    return `<div class="hub-weather"><strong>${Math.round(c.temperature_2m)}°</strong><span>${WEATHER[c.weather_code] || ""}<br><small>${esc(w.city)} · ${c.relative_humidity_2m}% · ${Math.round(c.wind_speed_10m)} km/h</small></span></div>
      <div class="hub-forecast">${d.time.slice(1, 4).map((t, i) => `<span>${new Date(t).toLocaleDateString([], { weekday: "short" })}<b>${Math.round(d.temperature_2m_max[i + 1])}° / ${Math.round(d.temperature_2m_min[i + 1])}°</b></span>`).join("")}</div>`;
  }

  /* ------------------------------------------------------------ AI */
  async function renderAi() {
    const a = await api("/api/hub/ai");
    if (tab !== "ai" || !dialog.open) return;
    body.innerHTML = `${a.approvals.length ? `<section class="hub-card hub-card--alert"><h3>Waiting for your answer</h3>${a.approvals.map(approvalHtml).join("")}</section>` : ""}
      <section class="hub-card"><h3>Sessions <small>Claude Code · Codex</small></h3>
      ${a.sessions.length ? a.sessions.map(s => `<div class="hub-session"><span class="hub-chip" data-state="${s.state}">${s.state}</span>
        <div><strong>${esc(s.project || "Session")}</strong><small>${esc(s.tool)}${s.model ? " · " + esc(s.model) : ""}${s.lastTool ? " · last: " + esc(s.lastTool) : ""}</small></div>
        <div class="hub-session__meta"><b>${fmtTokens(s.tokens)}</b><small>${ago(s.lastActivity)}</small></div></div>`).join("")
        : '<p class="hub-empty">No Claude Code or Codex sessions found on this PC yet.</p>'}</section>
      <p class="hub-note">Phone approvals are ${a.approvalsEnabled ? "on" : "off"}. Set up the Claude Code hook in Settings.</p>`;
    bindDecisions(body);
  }
  const approvalHtml = (p) => `<div class="hub-approval-row"><div><strong>${esc(p.tool)}</strong>${p.project ? `<small>${esc(p.project)}</small>` : ""}<code>${esc(p.detail)}</code></div>
    <div><button type="button" class="button" data-id="${p.id}" data-decision="deny">Deny</button><button type="button" class="button button--primary" data-id="${p.id}" data-decision="allow">Allow</button></div></div>`;
  function bindDecisions(root) {
    root.querySelectorAll("[data-decision]").forEach(b => b.addEventListener("click", act(async () => {
      await api(`/api/hub/approvals/${b.dataset.id}`, { method: "POST", body: JSON.stringify({ decision: b.dataset.decision }) });
      notify(b.dataset.decision === "allow" ? "Allowed" : "Denied");
      if (tab === "ai" && dialog.open) renderAi();
    })));
  }

  /* ------------------------------------------------------------ deck */
  const stepToLine = (s) => s.type === "launch" ? `launch ${s.name || s.id}` : s.type === "control" ? `control ${s.verb}${s.value != null ? " " + s.value : ""}`
    : s.type === "link" ? `link ${s.url}` : s.type === "keys" ? `keys ${s.combo}` : s.type === "text" ? `text ${s.text}` : `wait ${s.ms}`;
  async function lineToStep(line) {
    const [cmd, ...rest] = line.trim().split(/\s+/); const arg = line.trim().slice(cmd.length).trim();
    switch (cmd?.toLowerCase()) {
      case "keys": return { type: "keys", combo: arg };
      case "link": return { type: "link", url: arg };
      case "text": return { type: "text", text: arg };
      case "wait": return { type: "wait", ms: Number(arg) };
      case "control": return { type: "control", verb: rest[0], ...(rest[1] !== undefined ? { value: Number(rest[1]) } : {}) };
      case "launch": {
        apps ||= (await api("/api/apps/installed")).apps;
        const q = arg.toLowerCase();
        const app = apps.find(a => a.name.toLowerCase() === q) || apps.find(a => a.name.toLowerCase().includes(q));
        if (!app) throw new Error(`No app called “${arg}” on this PC`);
        return { type: "launch", id: app.id, name: app.name };
      }
      default: throw new Error(`Unknown step: ${line}`);
    }
  }
  async function renderDeck() {
    const deck = await api("/api/hub/deck");
    body.innerHTML = `<div class="hub-deck-head"><p class="hub-note">${deckEditing ? "Tap a button to edit it, or add a new macro." : "Tap to run. Macros can launch apps, open links, press keys, type text and control media."}</p>
      <button type="button" class="button" id="deck-edit">${deckEditing ? "Done" : "Edit deck"}</button></div>
      <div class="hub-deck">${deck.buttons.map(b => `<button type="button" class="hub-deck__btn" data-id="${esc(b.id)}" style="--deck:${esc(b.color)}"><strong>${esc(b.label)}</strong><small>${b.steps.length} step${b.steps.length > 1 ? "s" : ""}</small></button>`).join("")}
      ${deckEditing ? `<button type="button" class="hub-deck__btn hub-deck__add" data-new>${icon("plus")}<strong>New macro</strong></button>` : ""}</div>
      <form class="hub-form" id="deck-form" hidden><input type="hidden" name="macroId"><label>Label<input name="label" maxlength="40" required></label>
        <label>Color<input name="color" type="color" value="#b4edcc"></label>
        <label class="hub-form__full">Steps<textarea name="steps" rows="7" spellcheck="false" placeholder="${esc(STEP_HELP)}" required></textarea></label>
        <div class="hub-form__actions"><button type="button" class="button" id="deck-delete">Delete</button><button type="submit" class="button button--primary">Save macro</button></div></form>
      <section class="hub-card"><h3>Quick keys</h3><div class="hub-keys">${["ctrl+c", "ctrl+v", "ctrl+z", "ctrl+s", "alt+tab", "ctrl+shift+esc", "win+d", "win+l", "alt+f4", "f5", "ctrl+w", "ctrl+t"].map(k => `<button type="button" data-combo="${k}">${k}</button>`).join("")}</div>
        <form class="hub-inline" id="combo-form"><input name="combo" placeholder="Any combo, e.g. ctrl+shift+p" maxlength="40"><button class="button" type="submit">Press</button></form></section>`;
    api("/api/hub/presets").then(({ packs }) => {
      const host = document.createElement("section"); host.className = "hub-card hub-packs";
      host.innerHTML = `<h3>Preset packs <small>one tap adds the buttons to your deck</small></h3><div class="hub-packs__row">${packs.map(p => `<button type="button" class="button" data-pack="${esc(p.id)}">+ ${esc(p.name)} <small>${p.count}</small></button>`).join("")}</div>`;
      host.addEventListener("click", act(async (e) => {
        const b = e.target.closest("[data-pack]"); if (!b) return;
        const r = await api("/api/hub/presets/apply", { method: "POST", body: JSON.stringify({ pack: b.dataset.pack }) });
        notify(r.added ? `Added ${r.added} buttons` : "Already on your deck"); renderDeck();
      }));
      if (body.isConnected && tab === "deck") body.append(host);
    }).catch(() => {});
    const form = body.querySelector("#deck-form");
    body.querySelector("#deck-edit").addEventListener("click", () => { deckEditing = !deckEditing; renderDeck(); });
    body.querySelectorAll(".hub-deck__btn").forEach(b => b.addEventListener("click", act(async () => {
      if (b.hasAttribute("data-new") || deckEditing) {
        const existing = deck.buttons.find(x => x.id === b.dataset.id);
        form.hidden = false; form.macroId.value = existing?.id || ""; form.label.value = existing?.label || ""; form.color.value = existing?.color || "#b4edcc";
        form.steps.value = existing ? existing.steps.map(stepToLine).join("\n") : ""; form.querySelector("#deck-delete").hidden = !existing;
        form.scrollIntoView({ behavior: "smooth", block: "nearest" }); form.label.focus();
        return;
      }
      b.classList.add("is-running");
      try { await api("/api/hub/deck/run", { method: "POST", body: JSON.stringify({ id: b.dataset.id }) }); notify(`Ran ${b.querySelector("strong").textContent}`); }
      finally { b.classList.remove("is-running"); }
    })));
    form.addEventListener("submit", act(async (e) => {
      e.preventDefault();
      const steps = []; for (const line of form.steps.value.split("\n").filter(l => l.trim())) steps.push(await lineToStep(line));
      const item = { id: form.macroId.value || `d-${Date.now().toString(36)}`, label: form.label.value, color: form.color.value, steps };
      const buttons = deck.buttons.some(b => b.id === item.id) ? deck.buttons.map(b => b.id === item.id ? item : b) : [...deck.buttons, item];
      await api("/api/hub/deck", { method: "PUT", body: JSON.stringify({ buttons }) });
      notify("Macro saved"); renderDeck();
    }));
    form.querySelector("#deck-delete").addEventListener("click", act(async () => {
      await api("/api/hub/deck", { method: "PUT", body: JSON.stringify({ buttons: deck.buttons.filter(b => b.id !== form.macroId.value) }) });
      notify("Macro deleted"); renderDeck();
    }));
    const press = act(async (combo) => { await api("/api/hub/keys", { method: "POST", body: JSON.stringify({ combo }) }); notify(`Pressed ${combo}`); });
    body.querySelectorAll("[data-combo]").forEach(b => b.addEventListener("click", () => press(b.dataset.combo)));
    body.querySelector("#combo-form").addEventListener("submit", (e) => { e.preventDefault(); const v = e.target.combo.value.trim(); if (v) press(v); });
  }

  /* ------------------------------------------------------------ voice (Tara) */
  async function renderVoice() {
    const Web = window.SpeechRecognition || window.webkitSpeechRecognition;
    const native = typeof window.WinDockAndroid?.startVoice === "function";
    const canListen = native || Boolean(Web);
    const examples = ["Hey Tara, volume 40", "Pause", "Next track", "Open Spotify", "Open github.com", "Press ctrl shift t", "Type hello world", "Lock the PC", "Render image"];
    body.innerHTML = `<div class="hub-voice">
      <button type="button" class="hub-voice__mic" id="voice-mic" ${canListen ? "" : "disabled"} aria-label="Speak a command">${icon("mic")}</button>
      <p class="hub-voice__status" id="voice-status">${canListen ? "Tap the mic and say a command" : "This phone can't listen from here. Type below, or use the microphone key on your keyboard."}</p>
      <form class="hub-inline hub-voice__form" id="voice-form"><input name="cmd" autocomplete="off" enterkeyhint="send" placeholder='Say or type: "Hey Tara, volume 40"' maxlength="200"><button class="button button--primary" type="submit">Go</button></form>
      ${canListen ? `<label class="hub-switch"><input type="checkbox" id="voice-wake"> <span>Always listen for “Hey Tara” while this tab is open</span></label>` : ""}
      <div class="hub-voice__chips">${examples.map(x => `<button type="button" class="hub-chip" data-say="${esc(x)}">${esc(x)}</button>`).join("")}</div>
      <div class="hub-voice__log" id="voice-log" aria-live="polite"></div></div>`;
    const status = body.querySelector("#voice-status"), log = body.querySelector("#voice-log"), mic = body.querySelector("#voice-mic");
    let live = true, wake = false, listening = false, cancelListen = () => {};
    voiceStop = () => { live = false; wake = false; cancelListen(); try { window.WinDockAndroid?.stopVoice?.(); } catch { /* not on the phone app */ } };
    const addLog = (text, ok) => { const r = document.createElement("div"); r.className = "hub-row"; r.dataset.ok = String(ok); r.innerHTML = `<span>${esc(text)}</span>`; log.prepend(r); while (log.children.length > 8) log.lastChild.remove(); };
    const send = async (text) => {
      try {
        const r = await api("/api/hub/voice", { method: "POST", body: JSON.stringify({ text }) });
        addLog(`“${r.heard}” → ${r.message}`, r.ok); status.textContent = r.message; if (r.ok) notify(r.message);
      } catch (error) { addLog(`“${text}” → ${error.message}`, false); status.textContent = error.message; }
    };
    const listenOnce = () => new Promise((resolve, reject) => {
      if (native) {
        window.pairyVoiceResult = (text, error) => { window.pairyVoiceResult = null; error ? reject(new Error(error)) : resolve(text); };
        cancelListen = () => { window.pairyVoiceResult = null; reject(new Error("cancelled")); };
        window.WinDockAndroid.startVoice();
      } else {
        const r = new Web(); r.lang = navigator.language || "en-US"; r.interimResults = false; r.maxAlternatives = 1;
        let text = ""; r.onresult = (e) => { text = e.results[0]?.[0]?.transcript || ""; };
        r.onerror = (e) => reject(new Error(e.error || "error")); r.onend = () => resolve(text);
        cancelListen = () => { try { r.abort(); } catch { /* already stopped */ } reject(new Error("cancelled")); };
        r.start();
      }
    });
    const reason = (e) => e.message === "not-allowed" ? "Microphone permission was denied." : e.message === "no-speech" ? "I didn't hear anything." : e.message === "unavailable" ? "No speech recogniser is installed on this phone." : "Couldn't listen: " + e.message;
    const hear = async (requireWake) => {
      if (listening) return; listening = true; mic.dataset.live = "true"; status.textContent = requireWake ? "Listening for “Hey Tara”…" : "Listening…";
      try {
        const text = (await listenOnce()).trim();
        if (!live) return;
        if (!text) { if (!requireWake) status.textContent = "I didn't hear anything."; return; }
        if (requireWake && !/^(?:(?:hey|hi|ok|okay)\s+)?tara\b/i.test(text)) return;
        await send(text);
      } catch (e) { if (live && e.message !== "cancelled") { status.textContent = reason(e); if (e.message === "not-allowed" || e.message === "unavailable") wake = false, body.querySelector("#voice-wake") && (body.querySelector("#voice-wake").checked = false); } }
      finally { listening = false; mic.dataset.live = "false"; }
    };
    const loop = async () => { while (live && wake) { await hear(true); await new Promise(r => setTimeout(r, 400)); } if (live) status.textContent = "Tap the mic and say a command"; };
    mic.addEventListener("click", () => { if (listening) cancelListen(); else hear(false); });
    body.querySelector("#voice-wake")?.addEventListener("change", (e) => { wake = e.target.checked; if (wake) loop(); else cancelListen(); });
    body.querySelector("#voice-form").addEventListener("submit", act(async (e) => { e.preventDefault(); const v = e.target.cmd.value.trim(); if (!v) return; e.target.cmd.value = ""; await send(v); }));
    body.querySelectorAll("[data-say]").forEach(b => b.addEventListener("click", act(() => send(b.dataset.say))));
  }

  /* ------------------------------------------------------------ automation */
  async function renderAutomation() {
    const [settings, ha, gh, o] = await Promise.all([api("/api/hub/settings"), api("/api/hub/ha/states").catch(e => ({ configured: false, error: e.message })),
      api("/api/hub/github").catch(() => ({ repos: [] })), api("/api/hub/overview")]);
    const pcHost = location.hostname;
    body.innerHTML = `<div class="hub-grid">
      <section class="hub-card hub-card--wide"><h3>Webhooks <small>send values & notifications to your phone</small></h3>
        ${o.webhooks.length ? o.webhooks.map(h => `<div class="hub-row"><span>${esc(h.name)}</span><b>${esc(h.value ?? "")}</b><span>${esc(h.text || "")}</span><small>${ago(h.at)}</small></div>`).join("") : '<p class="hub-empty">No webhook values yet.</p>'}
        <pre class="hub-code">curl -X POST -H "x-pairy-token: ${esc(settings.webhookToken)}" \\
  -H "content-type: application/json" -d '{"value":42,"text":"Build finished"}' \\
  http://${esc(pcHost)}:8620/api/hub/hook/build</pre>
        <div class="hub-form__actions"><button type="button" class="button" id="hook-clear">Clear values</button><button type="button" class="button" id="hook-rotate">New token</button></div></section>
      <section class="hub-card"><h3>Home Assistant</h3>
        ${ha.configured ? (ha.entities.length ? ha.entities.map(e => `<div class="hub-row"><span>${esc(e.name)}</span><b>${esc(e.state)}${esc(e.unit || "")}</b><button type="button" class="button button--small" data-ha="${esc(e.id)}">Toggle</button></div>`).join("") : '<p class="hub-empty">Add entities below.</p>') : '<p class="hub-empty">Connect Home Assistant with a long-lived access token.</p>'}
        <form class="hub-form" id="ha-form"><label class="hub-form__full">Address<input name="url" placeholder="http://homeassistant.local:8123" value="${esc(settings.homeAssistant.url)}"></label>
          <label class="hub-form__full">Access token<input name="token" type="password" placeholder="${settings.homeAssistant.configured ? "Saved · leave blank to keep" : "Long-lived token"}" autocomplete="off"></label>
          <label class="hub-form__full">Entities<input name="entities" placeholder="light.desk, switch.fan" value="${esc(settings.homeAssistant.entities.join(", "))}"></label>
          <div class="hub-form__actions"><button type="submit" class="button button--primary">Save</button></div></form></section>
      <section class="hub-card"><h3>GitHub CI</h3>
        ${gh.repos.length ? gh.repos.map(r => `<div class="hub-row"><span>${esc(r.repo)}</span>${r.error ? `<small>${esc(r.error)}</small>` : `<span class="hub-chip" data-state="${esc(r.conclusion || r.status)}">${esc(r.conclusion || r.status)}</span><small>${esc(r.name || "")}</small>`}</div>`).join("") : '<p class="hub-empty">Add repositories in Settings.</p>'}</section></div>`;
    body.querySelector("#hook-rotate").addEventListener("click", act(async () => { await api("/api/hub/webhook-token/rotate", { method: "POST", body: "{}" }); notify("New webhook token"); renderAutomation(); }));
    body.querySelector("#hook-clear").addEventListener("click", act(async () => { await api("/api/hub/webhooks/clear", { method: "POST", body: "{}" }); renderAutomation(); }));
    body.querySelectorAll("[data-ha]").forEach(b => b.addEventListener("click", act(async () => { await api("/api/hub/ha/toggle", { method: "POST", body: JSON.stringify({ entity: b.dataset.ha }) }); setTimeout(() => renderAutomation(), 600); })));
    body.querySelector("#ha-form").addEventListener("submit", act(async (e) => {
      e.preventDefault(); const f = e.target;
      await api("/api/hub/ha", { method: "PUT", body: JSON.stringify({ url: f.url.value.trim(), token: f.token.value.trim(), entities: f.entities.value.split(",").map(s => s.trim()).filter(Boolean) }) });
      notify("Home Assistant saved"); renderAutomation();
    }));
  }

  /* ------------------------------------------------------------ tools */
  async function renderTools() {
    const { notes, radio: stations } = await api("/api/hub/notes");
    const remaining = Math.max(0, focus.endsAt - Date.now());
    body.innerHTML = `<div class="hub-grid">
      <section class="hub-card"><h3>Focus timer</h3><div class="hub-focus"><strong id="focus-time">${remaining ? fmtTime(remaining) : "25:00"}</strong><small id="focus-mode">${remaining ? (focus.mode === "focus" ? "Focus" : "Break") : "Ready"}</small></div>
        <div class="hub-form__actions"><button type="button" class="button" data-focus="5">5 min break</button><button type="button" class="button" data-focus="stop">Stop</button><button type="button" class="button button--primary" data-focus="25">Focus 25</button></div></section>
      <section class="hub-card"><h3>Radio ${radioName ? `<small>Playing ${esc(radioName)}</small>` : ""}</h3>
        ${stations.stations.map((s, i) => `<div class="hub-row"><span>${esc(s.name)}</span><button type="button" class="button button--small" data-station="${i}">${radioName === s.name && !radio.paused ? "Stop" : "Play"}</button></div>`).join("")}
        <form class="hub-inline" id="station-form"><input name="stationName" placeholder="Name" maxlength="60"><input name="url" type="url" placeholder="https://stream…" required><button class="button" type="submit">Add</button></form></section>
      <section class="hub-card"><h3>Checklist</h3><div id="check-list">${notes.checklist.map((c, i) => `<label class="hub-check"><input type="checkbox" data-check="${i}" ${c.done ? "checked" : ""}><span>${esc(c.text)}</span><button type="button" data-uncheck="${i}" aria-label="Remove">${icon("close")}</button></label>`).join("") || '<p class="hub-empty">Nothing to do.</p>'}</div>
        <form class="hub-inline" id="check-form"><input name="text" placeholder="Add an item" maxlength="200" required><button class="button" type="submit">Add</button></form></section>
      <section class="hub-card"><h3>Notes <small id="notes-state">Synced with your PC</small></h3><textarea id="hub-notes" rows="8" maxlength="20000" placeholder="Shared notes, saved on your PC">${esc(notes.text)}</textarea></section></div>`;
    const saveNotes = act(async (patch) => { await api("/api/hub/notes", { method: "PUT", body: JSON.stringify(patch) }); });
    let t; body.querySelector("#hub-notes").addEventListener("input", (e) => { body.querySelector("#notes-state").textContent = "Saving…"; clearTimeout(t); t = setTimeout(async () => { notes.text = e.target.value; await saveNotes({ notes }); const s = body.querySelector("#notes-state"); if (s) s.textContent = "Saved"; }, 700); });
    body.querySelectorAll("[data-check]").forEach(c => c.addEventListener("change", async () => { notes.checklist[c.dataset.check].done = c.checked; await saveNotes({ notes }); }));
    body.querySelectorAll("[data-uncheck]").forEach(b => b.addEventListener("click", async (e) => { e.preventDefault(); notes.checklist.splice(b.dataset.uncheck, 1); await saveNotes({ notes }); renderTools(); }));
    body.querySelector("#check-form").addEventListener("submit", async (e) => { e.preventDefault(); notes.checklist.push({ text: e.target.text.value.trim(), done: false }); await saveNotes({ notes }); renderTools(); });
    body.querySelector("#station-form").addEventListener("submit", act(async (e) => {
      e.preventDefault(); if (!e.target.url.value.startsWith("https://")) throw new Error("Use an https:// stream address");
      stations.stations.push({ name: e.target.stationName.value || "Station", url: e.target.url.value });
      await api("/api/hub/notes", { method: "PUT", body: JSON.stringify({ radio: stations }) }); renderTools();
    }));
    body.querySelectorAll("[data-station]").forEach(b => b.addEventListener("click", () => {
      const s = stations.stations[b.dataset.station];
      if (radioName === s.name && !radio.paused) { radio.pause(); radio.removeAttribute("src"); radioName = ""; }
      else { radio.src = s.url; radioName = s.name; radio.play().catch(() => notify("This stream could not start", true)); }
      renderTools();
    }));
    body.querySelectorAll("[data-focus]").forEach(b => b.addEventListener("click", () => {
      clearInterval(focus.interval);
      if (b.dataset.focus === "stop") { focus.endsAt = 0; renderTools(); return; }
      focus.mode = b.dataset.focus === "25" ? "focus" : "break"; focus.endsAt = Date.now() + Number(b.dataset.focus) * 60_000;
      focus.interval = setInterval(tickFocus, 1000); tickFocus();
    }));
  }
  const fmtTime = (ms) => `${String(Math.floor(ms / 60000)).padStart(2, "0")}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
  function tickFocus() {
    const left = focus.endsAt - Date.now();
    const t = document.getElementById("focus-time"), m = document.getElementById("focus-mode");
    if (left <= 0) { clearInterval(focus.interval); focus.endsAt = 0; navigator.vibrate?.([200, 100, 200]); notify(focus.mode === "focus" ? "Focus done · take a break" : "Break over"); if (t) t.textContent = "00:00"; return; }
    if (t) t.textContent = fmtTime(left); if (m) m.textContent = focus.mode === "focus" ? "Focus" : "Break";
  }

  /* ------------------------------------------------------------ settings */
  async function renderSettings() {
    const { settings } = await api("/api/hub/settings");
    body.innerHTML = `<form class="hub-form hub-card" id="hub-settings">
      <label>City for weather<input name="city" value="${esc(settings.city)}" placeholder="Hyderabad"></label>
      <label>Idle screen after (minutes, 0 = off)<input name="idleMinutes" type="number" min="0" max="60" value="${settings.idleMinutes}"></label>
      <label class="hub-form__full">GitHub repositories (owner/name, comma separated)<input name="githubRepos" value="${esc(settings.githubRepos.join(", "))}" placeholder="yeshwanthkumardomala/pairy"></label>
      <label class="setting-row hub-form__full">Answer Claude Code permission prompts on this phone<input name="approvals" class="switch" type="checkbox" role="switch" ${settings.approvals ? "checked" : ""}></label>
      <div class="hub-form__actions"><button type="submit" class="button button--primary">Save settings</button></div></form>
      <section class="hub-card"><h3>Claude Code approvals setup</h3><p class="hub-note">Add this to <code>~/.claude/settings.json</code> on the PC. Pairy's installer folder already contains the hook.</p>
      <pre class="hub-code">{ "hooks": { "PreToolUse": [ { "matcher": "Bash|Edit|Write|MultiEdit|NotebookEdit|WebFetch",
  "hooks": [ { "type": "command", "timeout": 120,
    "command": "\\"%LOCALAPPDATA%\\\\Programs\\\\Pairy\\\\node.exe\\" \\"%LOCALAPPDATA%\\\\Programs\\\\Pairy\\\\src\\\\pairy-claude-hook.mjs\\"" } ] } ] } }</pre>
      <p class="hub-note">On Linux use <code>node /opt/windock/src/pairy-claude-hook.mjs</code> (or wherever Pairy is installed). If the phone doesn't answer within two minutes, Claude Code asks on the PC as usual.</p></section>`;
    body.querySelector("#hub-settings").addEventListener("submit", act(async (e) => {
      e.preventDefault(); const f = e.target;
      const r = await api("/api/hub/settings", { method: "PUT", body: JSON.stringify({ city: f.city.value, idleMinutes: Number(f.idleMinutes.value), approvals: f.approvals.checked,
        githubRepos: f.githubRepos.value.split(",").map(s => s.trim()).filter(Boolean) }) });
      idleMinutes = r.settings.idleMinutes; notify(r.settings.city ? `Saved · weather for ${r.settings.city}` : "Settings saved");
    }));
  }

  /* ------------------------------------------------------------ approvals pop-up */
  let shownApproval = null, since = 0;
  approvalDialog.querySelectorAll("[data-decide]").forEach(b => b.addEventListener("click", act(async () => {
    const id = shownApproval; approvalDialog.close(); shownApproval = null;
    if (id) await api(`/api/hub/approvals/${id}`, { method: "POST", body: JSON.stringify({ decision: b.dataset.decide }) });
    notify(b.dataset.decide === "allow" ? "Allowed on your PC" : "Denied");
  })));
  let settingsLoaded = false;
  async function poll() {
    if (!isPaired() || document.hidden) return;
    if (!settingsLoaded) { settingsLoaded = true; api("/api/hub/settings").then(r => { idleMinutes = r.settings.idleMinutes; }).catch(() => { settingsLoaded = false; }); }
    const r = await api(`/api/hub/events?since=${since}`).catch(() => null);
    if (!r) return;
    for (const e of r.events) { since = Math.max(since, e.at); if (e.kind === "webhook") notify(e.title); }
    const next = r.approvals[0];
    if (next && shownApproval !== next.id) {
      shownApproval = next.id; hideIdle();
      approvalDialog.querySelector("#hub-approval-source").textContent = (next.source || "Claude Code").toUpperCase();
      approvalDialog.querySelector("#hub-approval-title").textContent = `Allow ${next.tool}?`;
      approvalDialog.querySelector("#hub-approval-project").textContent = next.project ? `Project: ${next.project}` : "";
      approvalDialog.querySelector("#hub-approval-detail").textContent = next.detail;
      if (!approvalDialog.open) approvalDialog.showModal();
      navigator.vibrate?.([120, 60, 120]);
    } else if (!next && approvalDialog.open) { approvalDialog.close(); shownApproval = null; }
  }
  setInterval(() => poll(), 2500);

  /* ------------------------------------------------------------ idle dock screen */
  let idleMinutes = 3, lastActive = Date.now(), idleTimer = null;
  const wake = () => { lastActive = Date.now(); if (!idle.hidden) hideIdle(); };
  ["pointerdown", "keydown", "wheel"].forEach(ev => document.addEventListener(ev, wake, { capture: true, passive: true }));
  function hideIdle() { idle.hidden = true; clearInterval(idleTimer); idleTimer = null; }
  async function paintIdle() {
    const now = new Date();
    idle.querySelector("#idle-time").textContent = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    idle.querySelector("#idle-date").textContent = now.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
    if (now.getSeconds() % 10 && lastOverview) return;
    const o = await api("/api/hub/overview").catch(() => null); if (!o) return;
    const w = (now.getMinutes() % 10 === 0 || !lastOverview?.weather) ? await api("/api/hub/weather").catch(() => lastOverview?.weather) : lastOverview.weather;
    lastOverview = { ...o, weather: w };
    idle.querySelector("#idle-cards").innerHTML = `<div><span>${esc(o.pc.hostName)}</span><strong>CPU ${o.pc.cpu ?? "–"}% · RAM ${o.pc.memory.usedPct}%</strong></div>
      ${w?.configured ? `<div><span>${esc(w.city)}</span><strong>${Math.round(w.current.temperature_2m)}° ${WEATHER[w.current.weather_code] || ""}</strong></div>` : ""}
      <div><span>AI coding</span><strong>${o.ai.active} active${o.approvals ? ` · ${o.approvals} waiting` : ""}</strong></div>
      ${o.webhooks.slice(-1).map(h => `<div><span>${esc(h.name)}</span><strong>${esc(h.value ?? h.text ?? "")}</strong></div>`).join("")}`;
  }
  function showIdle() {
    if (!idle.hidden || approvalDialog.open) return;
    idle.hidden = false; paintIdle(); idleTimer = setInterval(() => paintIdle().catch(() => {}), 1000);
  }
  idle.addEventListener("click", hideIdle);
  setInterval(() => {
    if (!isPaired() || !idleMinutes || document.hidden) return;
    if (Date.now() - lastActive > idleMinutes * 60_000) showIdle();
  }, 5000);

  return { open, showIdle, hideIdle };
}
