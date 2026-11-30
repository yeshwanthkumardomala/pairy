/**
 * Pairy Hub: the features merged in from Hubuddy and PhoneBox.
 *
 * - Live PC stats (CPU, RAM, disks, network, uptime) for the dashboard and idle screen
 * - AI coding sessions (Claude Code, Codex) read from their local session logs
 * - Claude Code permission prompts answered Allow / Deny from the phone (PreToolUse hook)
 * - Control Deck: multi-step macros (apps, links, media/system controls, key combos, text, waits)
 * - Automation: token-protected webhooks with values and notifications, Home Assistant toggles
 * - Everyday tools: notes, checklist, internet radio stations, weather, GitHub CI status
 *
 * Every phone-facing route sits behind the host's existing pairing/session check.
 * Only two routes are reachable without a phone session: the Claude Code hook
 * (loopback only, custom header) and webhooks (per-host secret token).
 */

import { cpus, totalmem, freemem, uptime, loadavg, hostname, homedir, networkInterfaces, platform } from "node:os";
import { readFile, writeFile, readdir, stat, open, statfs, mkdir } from "node:fs/promises";
import { join, dirname, basename } from "node:path";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { execFile } from "node:child_process";
import { validateControl, isDestructiveVerb } from "./platform/contract.js";
import { linkApp } from "./links.js";

const MAX_DECK_BUTTONS = 96, MAX_STEPS = 24, MAX_WAIT_MS = 10_000;
const MAX_NOTES = 20_000, MAX_CHECKLIST = 100, MAX_STATIONS = 30, MAX_REPOS = 8, MAX_HA_ENTITIES = 24;
const APPROVAL_TIMEOUT_MS = 110_000;
const STEP_TYPES = ["launch", "control", "link", "keys", "text", "wait"];
export const WIDGET_TYPES = ["clock", "date", "world-clock", "countdown", "stopwatch", "focus", "label",
  "cpu", "cpu-cores", "memory", "disks", "network", "uptime", "battery", "pc-info", "pc-summary",
  "weather", "forecast", "ai-summary", "ai-sessions", "approvals",
  "deck-button", "deck-grid", "quick-key", "app", "media", "now-playing", "volume", "power",
  "webhook", "webhook-feed", "events", "notes", "checklist", "radio", "ha-entity", "github"];
const MAX_PAGES = 8, MAX_WIDGETS = 40;

const DEFAULT_STORE = () => ({
  version: 1,
  webhookToken: randomBytes(18).toString("hex"),
  settings: { city: "", lat: null, lon: null, idleMinutes: 3, githubRepos: [], approvals: true },
  deck: { buttons: [
    { id: "d-playpause", label: "Play / Pause", color: "#a3e6be", steps: [{ type: "control", verb: "media-play-pause" }] },
    { id: "d-mute", label: "Mute", color: "#d0e2ff", steps: [{ type: "control", verb: "mute-toggle" }] },
    { id: "d-copy", label: "Copy", color: "#e7d4ff", steps: [{ type: "keys", combo: "ctrl+c" }] },
    { id: "d-paste", label: "Paste", color: "#f8dcc0", steps: [{ type: "keys", combo: "ctrl+v" }] },
    { id: "d-lock", label: "Lock PC", color: "#ffd9d6", steps: [{ type: "control", verb: "lock" }] },
  ] },
  notes: { text: "", checklist: [] },
  radio: { stations: [
    { name: "SomaFM Groove Salad", url: "https://ice1.somafm.com/groovesalad-128-mp3" },
    { name: "SomaFM Lush", url: "https://ice1.somafm.com/lush-128-mp3" },
    { name: "SomaFM Deep Space One", url: "https://ice1.somafm.com/deepspaceone-128-mp3" },
  ] },
  homeAssistant: { url: "", token: "", entities: [] },
  webhooks: {},
  board: null,
});

/** Validate a board layout: pages of widgets on a 6-column grid, each with a small string-only config. */
export function cleanBoard(body) {
  if (!Array.isArray(body?.pages) || !body.pages.length) throw bad("Board needs at least one page.");
  return { pages: body.pages.slice(0, MAX_PAGES).map((page, p) => ({
    name: str(page?.name, 30) || `Page ${p + 1}`,
    widgets: (Array.isArray(page?.widgets) ? page.widgets : []).slice(0, MAX_WIDGETS).map((w) => {
      if (!WIDGET_TYPES.includes(w?.type)) throw bad(`Unknown widget: ${String(w?.type).slice(0, 30)}`);
      const config = {};
      if (w.config && typeof w.config === "object") for (const [k, v] of Object.entries(w.config).slice(0, 8))
        if (/^[a-z]{1,20}$/i.test(k) && (typeof v === "string" || typeof v === "number" || typeof v === "boolean")) config[k] = typeof v === "string" ? v.slice(0, 200) : v;
      const size = (n, max) => Math.max(1, Math.min(max, Math.round(Number(n) || 1)));
      return { id: typeof w.id === "string" && /^[\w-]{1,40}$/.test(w.id) ? w.id : `w-${randomBytes(4).toString("hex")}`, type: w.type, w: size(w.w, 6), h: size(w.h, 4), config };
    }),
  })) };
}

const str = (v, max) => typeof v === "string" ? v.slice(0, max) : "";
const httpUrl = (v) => { try { const u = new URL(v); return ["http:", "https:"].includes(u.protocol) && !u.username && !u.password ? u.href : null; } catch { return null; } };
const bad = (message, status = 400) => Object.assign(new Error(message), { status });

/* ---------------------------------------------------------------- creative deck packs */

const K = (id, label, combo, color) => ({ id, label, color, steps: [{ type: "keys", combo }] });
export const PRESET_PACKS = {
  blender: { name: "Blender", buttons: [
    K("bl-render", "Render image", "f12", "#ffd9d6"), K("bl-view", "View render", "f11", "#ffd9d6"), K("bl-anim", "Render animation", "ctrl+f12", "#ffd9d6"),
    K("bl-save", "Save", "ctrl+s", "#d0e2ff"), K("bl-undo", "Undo", "ctrl+z", "#e7d4ff"), K("bl-redo", "Redo", "ctrl+shift+z", "#e7d4ff"),
    K("bl-search", "Search menu", "f3", "#a3e6be"), K("bl-add", "Add object", "shift+a", "#a3e6be"), K("bl-edit", "Edit / object mode", "tab", "#f8dcc0"),
    K("bl-play", "Play animation", "space", "#a3e6be"), K("bl-grab", "Grab", "g", "#f8dcc0"), K("bl-rot", "Rotate", "r", "#f8dcc0"),
    K("bl-scale", "Scale", "s", "#f8dcc0"), K("bl-extrude", "Extrude", "e", "#f8dcc0"), K("bl-delete", "Delete", "x", "#ffd9d6"),
    K("bl-full", "Maximize area", "ctrl+space", "#d0e2ff")] },
  davinci: { name: "DaVinci Resolve", buttons: [
    K("dv-play", "Play / Pause", "space", "#a3e6be"), K("dv-rev", "Play reverse", "j", "#d0e2ff"), K("dv-stop", "Stop", "k", "#ffd9d6"), K("dv-fwd", "Play forward", "l", "#d0e2ff"),
    K("dv-blade", "Split clip", "ctrl+b", "#ffd9d6"), K("dv-select", "Select tool", "a", "#f8dcc0"), K("dv-bladetool", "Blade tool", "b", "#f8dcc0"),
    K("dv-in", "Mark in", "i", "#e7d4ff"), K("dv-out", "Mark out", "o", "#e7d4ff"), K("dv-marker", "Add marker", "m", "#e7d4ff"), K("dv-snap", "Snapping", "n", "#f8dcc0"),
    K("dv-delete", "Delete", "backspace", "#ffd9d6"), K("dv-ripple", "Ripple delete", "shift+backspace", "#ffd9d6"),
    K("dv-undo", "Undo", "ctrl+z", "#e7d4ff"), K("dv-save", "Save", "ctrl+s", "#d0e2ff"),
    K("dv-cut", "Cut page", "shift+3", "#b4edcc"), K("dv-edit", "Edit page", "shift+4", "#b4edcc"), K("dv-fusion", "Fusion page", "shift+5", "#b4edcc"),
    K("dv-color", "Color page", "shift+6", "#b4edcc"), K("dv-audio", "Fairlight page", "shift+7", "#b4edcc"), K("dv-deliver", "Deliver page", "shift+8", "#b4edcc")] },
  photoshop: { name: "Photoshop", buttons: [
    K("ps-move", "Move", "v", "#f8dcc0"), K("ps-brush", "Brush", "b", "#f8dcc0"), K("ps-eraser", "Eraser", "e", "#f8dcc0"), K("ps-transform", "Free transform", "ctrl+t", "#a3e6be"),
    K("ps-dup", "Duplicate layer", "ctrl+j", "#a3e6be"), K("ps-new", "New layer", "ctrl+shift+n", "#a3e6be"), K("ps-undo", "Undo", "ctrl+z", "#e7d4ff"),
    K("ps-step", "Step back", "ctrl+alt+z", "#e7d4ff"), K("ps-save", "Save", "ctrl+s", "#d0e2ff"), K("ps-saveas", "Save as", "ctrl+shift+s", "#d0e2ff")] },
  vscode: { name: "VS Code", buttons: [
    K("vs-palette", "Command palette", "ctrl+shift+p", "#a3e6be"), K("vs-open", "Quick open", "ctrl+p", "#a3e6be"), K("vs-run", "Run / debug", "f5", "#b4edcc"),
    K("vs-side", "Toggle sidebar", "ctrl+b", "#d0e2ff"), K("vs-save", "Save all", "ctrl+k", "#d0e2ff"), K("vs-find", "Find in files", "ctrl+shift+f", "#f8dcc0"),
    K("vs-fmt", "Format document", "shift+alt+f", "#e7d4ff"), K("vs-term", "Close editor", "ctrl+w", "#ffd9d6")] },
  slides: { name: "Presentation", buttons: [
    K("sl-start", "Start slideshow", "f5", "#b4edcc"), K("sl-next", "Next slide", "right", "#a3e6be"), K("sl-prev", "Previous slide", "left", "#d0e2ff"),
    K("sl-black", "Black screen", "b", "#e7d4ff"), K("sl-end", "End show", "esc", "#ffd9d6")] },
};

/**
 * Turn a spoken or typed command ("Hey Tara, volume to 40") into one allowlisted action, or null.
 * Pure function: nothing here reaches a shell; the caller runs the action through the normal step runner.
 */
export function parseVoice(input, { deck = [], apps = [] } = {}) {
  let t = String(input ?? "").toLowerCase().replace(/ dot /g, ".").replace(/[,!?]+/g, " ").replace(/\.+(?=\s|$)/g, "").replace(/\s+/g, " ").trim().slice(0, 200);
  t = t.replace(/^(?:(?:hey|hi|ok|okay)\s+)?tara\b\s*/, "").replace(/^(?:please|can you|could you)\s+/, "").replace(/\s+please$/, "").trim();
  if (!t) return null;
  const control = (verb, value) => ({ type: "control", verb, ...(value !== undefined ? { value } : {}) });
  let m;
  if ((m = t.match(/^(?:set |turn )?(?:the )?volume (?:to |at )?(\d{1,3})(?: percent)?$/) || t.match(/^(?:set )?volume (\d{1,3})$/))) return control("volume-set", Math.min(100, Number(m[1])));
  if ((m = t.match(/^(?:set |turn )?(?:the )?brightness (?:to |at )?(\d{1,3})(?: percent)?$/))) return control("brightness-set", Math.min(100, Number(m[1])));
  if (/^(?:volume up|turn (?:it |the volume )?up|louder|increase (?:the )?volume)$/.test(t)) return control("volume-up");
  if (/^(?:volume down|turn (?:it |the volume )?down|quieter|lower (?:the )?volume|decrease (?:the )?volume)$/.test(t)) return control("volume-down");
  if (/^(?:mute|unmute|toggle mute|mute (?:the )?(?:pc|sound|audio))$/.test(t)) return control("mute-toggle");
  if (/^(?:play|pause|resume|play pause|play music|pause music|pause (?:the )?(?:music|video|song)|play (?:the )?(?:music|video|song))$/.test(t)) return control("media-play-pause");
  if (/^(?:next|next (?:track|song|video)|skip|skip (?:this )?(?:track|song))$/.test(t)) return control("media-next");
  if (/^(?:previous|previous (?:track|song)|go back|last (?:track|song))$/.test(t)) return control("media-previous");
  if (/^stop (?:the )?(?:music|media|playback)$/.test(t)) return control("media-stop");
  if (/^lock(?: (?:the |my )?(?:pc|computer|screen))?$/.test(t)) return control("lock");
  if ((m = t.match(/^(?:type|write|dictate) (.+)$/))) return { type: "text", text: m[1] };
  if ((m = t.match(/^press ((?:(?:control|ctrl|shift|alt|windows|win)(?: plus)? )*[a-z0-9]+|(?:enter|tab|escape|space|backspace|delete|home|end|page up|page down|up|down|left|right|f\d{1,2}))$/))) {
    const words = m[1].replace(/ plus /g, " ").replace(/page up/, "pageup").replace(/page down/, "pagedown").replace(/\bwindows\b/, "win").split(" ");
    const combo = words.join("+");
    if (parseCombo(combo)) return { type: "keys", combo };
  }
  if ((m = t.match(/^(?:open|go to|launch|start)\s+(?:the )?([a-z0-9 .\-]+?)(?: app)?$/))) {
    const name = m[1].trim();
    const site = name.match(/^([a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|org|net|io|dev|app|ai|co|in|edu|gov))$/);
    if (site) return { type: "link", url: `https://${site[1]}` };
    const hit = apps.find(a => a.name.toLowerCase() === name) || apps.find(a => a.name.toLowerCase().startsWith(name)) || apps.find(a => a.name.toLowerCase().includes(name));
    if (hit) return { type: "launch", id: hit.id, name: hit.name };
  }
  const phrase = t.replace(/^(?:run|start|press|tap|hit|do|trigger|use|activate)\s+(?:the )?/, "").trim();
  const lower = (b) => b.label.toLowerCase();
  const button = deck.find(b => lower(b) === phrase) || deck.find(b => lower(b).startsWith(phrase) && phrase.length >= 3)
    || deck.find(b => phrase.includes(lower(b)) && lower(b).length >= 3) || deck.find(b => lower(b).includes(phrase) && phrase.length >= 4);
  return button ? { type: "deck", id: button.id, label: button.label } : null;
}

/* ---------------------------------------------------------------- key combos */

const KEY_NAMES = new Set(["enter", "tab", "esc", "escape", "space", "backspace", "delete", "del", "home", "end",
  "pageup", "pagedown", "up", "down", "left", "right", "insert", "printscreen",
  ...Array.from({ length: 24 }, (_, i) => `f${i + 1}`)]);
const MODS = ["ctrl", "shift", "alt", "win"];

/** "ctrl+shift+t" → { mods: [...], key: "t" } or null. Strict allowlist; nothing free-form reaches a shell. */
export function parseCombo(value) {
  if (typeof value !== "string" || value.length > 40) return null;
  const parts = value.toLowerCase().split("+").map(p => p.trim()).filter(Boolean);
  if (!parts.length || parts.length > 5) return null;
  const key = parts.pop();
  const mods = [...new Set(parts.map(p => p === "control" ? "ctrl" : p === "cmd" || p === "super" || p === "meta" ? "win" : p))];
  if (mods.some(m => !MODS.includes(m))) return null;
  if (!(/^[a-z0-9]$/.test(key) || KEY_NAMES.has(key))) return null;
  return { mods, key };
}

const SENDKEYS_NAMES = { enter: "{ENTER}", tab: "{TAB}", esc: "{ESC}", escape: "{ESC}", space: " ", backspace: "{BACKSPACE}",
  delete: "{DELETE}", del: "{DELETE}", home: "{HOME}", end: "{END}", pageup: "{PGUP}", pagedown: "{PGDN}", up: "{UP}",
  down: "{DOWN}", left: "{LEFT}", right: "{RIGHT}", insert: "{INSERT}", printscreen: "{PRTSC}" };
const XDO_NAMES = { enter: "Return", tab: "Tab", esc: "Escape", escape: "Escape", space: "space", backspace: "BackSpace",
  delete: "Delete", del: "Delete", home: "Home", end: "End", pageup: "Prior", pagedown: "Next", up: "Up", down: "Down",
  left: "Left", right: "Right", insert: "Insert", printscreen: "Print" };

function run(file, args, timeout = 8000) {
  return new Promise((resolve, reject) => execFile(file, args, { timeout, windowsHide: true, shell: false },
    (err, stdout) => err ? reject(err) : resolve(String(stdout ?? ""))));
}

/** Keyboard helper: Windows via a fixed PowerShell script fed only allowlisted tokens; Linux via xdotool or wtype. */
export function createKeySender({ os = platform(), exec = run } = {}) {
  // Win+key needs keybd_event; SendKeys covers everything else.
  const WIN_SCRIPT = `param([string]$keys,[int]$win,[int]$vk)
Add-Type -Namespace P -Name K -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte v,byte s,int f,int e);'
if ($win -eq 1) { [P.K]::keybd_event(0x5B,0,0,0); if ($vk -gt 0) { [P.K]::keybd_event([byte]$vk,0,0,0); [P.K]::keybd_event([byte]$vk,0,2,0) }; [P.K]::keybd_event(0x5B,0,2,0) }
else { (New-Object -ComObject WScript.Shell).SendKeys($keys) }`;
  const TEXT_SCRIPT = `param([string]$b64)
$t=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b64))
$e=($t.ToCharArray() | ForEach-Object { if ('+^%~(){}[]'.Contains([string]$_)) { '{' + $_ + '}' } elseif ($_ -eq [char]10) { '{ENTER}' } else { [string]$_ } }) -join ''
(New-Object -ComObject WScript.Shell).SendKeys($e)`;
  const ps = (script, args) => exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command",
    `& { ${script} } ${args.map(a => `'${String(a).replace(/'/g, "''")}'`).join(" ")}`]);
  async function linux(args, wtypeArgs) {
    try { return await exec("xdotool", args); }
    catch { return await exec("wtype", wtypeArgs); }
  }
  return {
    async combo(value) {
      const c = parseCombo(value);
      if (!c) throw bad("Unsupported key combination.");
      if (os === "win32") {
        if (c.mods.includes("win")) {
          const vk = /^[a-z0-9]$/.test(c.key) ? c.key.toUpperCase().charCodeAt(0) : 0;
          return ps(WIN_SCRIPT, ["", 1, vk]);
        }
        const prefix = c.mods.map(m => ({ ctrl: "^", shift: "+", alt: "%" })[m]).join("");
        const key = /^f\d+$/.test(c.key) ? `{${c.key.toUpperCase()}}` : SENDKEYS_NAMES[c.key] || c.key;
        return ps(WIN_SCRIPT, [prefix + key, 0, 0]);
      }
      const key = /^f\d+$/.test(c.key) ? c.key.toUpperCase() : XDO_NAMES[c.key] || c.key;
      const xmods = c.mods.map(m => ({ ctrl: "ctrl", shift: "shift", alt: "alt", win: "super" })[m]);
      const w = []; for (const m of c.mods) w.push("-M", { ctrl: "ctrl", shift: "shift", alt: "alt", win: "logo" }[m]);
      w.push("-k", key); for (const m of c.mods) w.push("-m", { ctrl: "ctrl", shift: "shift", alt: "alt", win: "logo" }[m]);
      return linux(["key", "--clearmodifiers", [...xmods, key].join("+")], w);
    },
    async text(value) {
      const text = str(value, 2000);
      if (!text) return;
      if (os === "win32") return ps(TEXT_SCRIPT, [Buffer.from(text, "utf8").toString("base64")]);
      return linux(["type", "--delay", "8", "--", text], ["--", text]);
    },
  };
}

/* ---------------------------------------------------------------- PC stats */

export function createStats({ statsProvider = null } = {}) {
  let prevCpu = snapshotCpu(), prevNet = null;
  function snapshotCpu() {
    return cpus().map(c => { const t = c.times; return { idle: t.idle, total: t.user + t.nice + t.sys + t.idle + t.irq }; });
  }
  async function netBytes() {
    if (platform() !== "linux") return null;
    try {
      const text = await readFile("/proc/net/dev", "utf8");
      let rx = 0, tx = 0;
      for (const line of text.split("\n").slice(2)) {
        const [name, rest] = line.split(":"); if (!rest || name.trim() === "lo") continue;
        const f = rest.trim().split(/\s+/).map(Number); rx += f[0] || 0; tx += f[8] || 0;
      }
      return { rx, tx, at: Date.now() };
    } catch { return null; }
  }
  async function disks() {
    const roots = platform() === "win32" ? ["C:\\", "D:\\", "E:\\"] : ["/", homedir()];
    const out = [], seen = new Set();
    for (const root of roots) {
      try {
        const s = await statfs(root);
        const total = s.blocks * s.bsize, free = s.bavail * s.bsize;
        const key = `${total}:${s.blocks}`;
        if (!total || seen.has(key)) continue; seen.add(key);
        out.push({ name: root, totalGb: +(total / 2 ** 30).toFixed(1), usedPct: Math.round(((total - free) / total) * 100) });
      } catch { /* drive absent */ }
    }
    return out;
  }
  return async function stats() {
    const now = snapshotCpu();
    const perCore = now.map((c, i) => {
      const p = prevCpu[i]; if (!p) return 0;
      const total = c.total - p.total, idle = c.idle - p.idle;
      return total > 0 ? Math.max(0, Math.min(100, Math.round(100 * (1 - idle / total)))) : 0;
    });
    prevCpu = now;
    const net = await netBytes();
    let rate = null;
    if (net && prevNet && net.at > prevNet.at) {
      const sec = (net.at - prevNet.at) / 1000;
      rate = { downKbps: Math.round((net.rx - prevNet.rx) / 1024 / sec), upKbps: Math.round((net.tx - prevNet.tx) / 1024 / sec) };
    }
    if (net) prevNet = net;
    const extra = statsProvider ? await statsProvider().catch(() => ({})) : {};
    const total = totalmem(), free = freemem();
    const cpu = perCore.length ? Math.round(perCore.reduce((a, b) => a + b, 0) / perCore.length) : null;
    const addresses = Object.values(networkInterfaces()).flat().filter(a => a && a.family === "IPv4" && !a.internal).map(a => a.address).slice(0, 4);
    return {
      hostName: hostname(), platform: platform(), cpuModel: cpus()[0]?.model?.trim() || "", cores: perCore.length,
      cpu: Number.isFinite(extra?.cpu) ? extra.cpu : cpu, perCore,
      memory: { usedPct: Math.round(((total - free) / total) * 100), totalGb: +(total / 2 ** 30).toFixed(1), usedGb: +((total - free) / 2 ** 30).toFixed(1) },
      disks: await disks(), network: rate, addresses,
      uptimeHours: +(uptime() / 3600).toFixed(1), load: platform() === "win32" ? null : loadavg().map(n => +n.toFixed(2)),
      battery: extra?.battery ?? null, charging: extra?.charging ?? null, at: Date.now(),
    };
  };
}

/* ---------------------------------------------------------------- AI sessions */

async function tail(file, bytes = 96 * 1024) {
  const fh = await open(file, "r");
  try {
    const { size } = await fh.stat();
    const start = Math.max(0, size - bytes);
    const buf = Buffer.alloc(size - start);
    await fh.read(buf, 0, buf.length, start);
    const lines = buf.toString("utf8").split("\n");
    if (start > 0) lines.shift();
    return lines.filter(Boolean);
  } finally { await fh.close(); }
}

async function newestFiles(dir, match, depth, limit) {
  const found = [];
  async function walk(d, level) {
    let entries; try { entries = await readdir(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = join(d, e.name);
      if (e.isDirectory() && level < depth) await walk(full, level + 1);
      else if (e.isFile() && match(e.name)) { try { found.push({ file: full, mtime: (await stat(full)).mtimeMs }); } catch { /* raced */ } }
    }
  }
  await walk(dir, 0);
  return found.sort((a, b) => b.mtime - a.mtime).slice(0, limit);
}

export function createAiSessions({ home = homedir(), now = Date.now } = {}) {
  let cache = null, cachedAt = 0;
  async function claude() {
    const files = await newestFiles(join(home, ".claude", "projects"), n => n.endsWith(".jsonl"), 1, 6);
    const out = [];
    for (const { file, mtime } of files) {
      let model = "", tokens = 0, cwd = "", lastTool = "", waiting = false;
      try {
        for (const line of await tail(file)) {
          let e; try { e = JSON.parse(line); } catch { continue; }
          if (e.cwd) cwd = e.cwd;
          const m = e.message;
          if (m?.model) model = m.model;
          if (m?.usage) tokens = (m.usage.input_tokens || 0) + (m.usage.cache_read_input_tokens || 0) + (m.usage.output_tokens || 0);
          if (Array.isArray(m?.content)) for (const c of m.content) if (c?.type === "tool_use") lastTool = str(c.name, 40);
          if (e.type === "assistant") waiting = m?.stop_reason === "end_turn";
        }
      } catch { continue; }
      const age = now() - mtime;
      out.push({ tool: "Claude Code", project: basename(cwd || dirname(file)).replace(/^-/, "").slice(0, 60), model: str(model, 40),
        tokens, lastTool, lastActivity: mtime, state: age < 90_000 ? (waiting ? "waiting" : "working") : age < 30 * 60_000 ? "idle" : "done" });
    }
    return out;
  }
  async function codex() {
    const files = await newestFiles(join(home, ".codex", "sessions"), n => /^rollout-.*\.jsonl$/.test(n), 4, 4);
    const out = [];
    for (const { file, mtime } of files) {
      let model = "", cwd = "", tokens = 0;
      try {
        for (const line of await tail(file, 64 * 1024)) {
          let e; try { e = JSON.parse(line); } catch { continue; }
          const p = e.payload || {};
          if (p.model) model = p.model;
          if (p.cwd) cwd = p.cwd;
          const t = p.info?.total_token_usage; if (t?.total_tokens) tokens = t.total_tokens;
        }
      } catch { continue; }
      const age = now() - mtime;
      out.push({ tool: "Codex", project: basename(cwd || "codex").slice(0, 60), model: str(model, 40), tokens, lastTool: "",
        lastActivity: mtime, state: age < 90_000 ? "working" : age < 30 * 60_000 ? "idle" : "done" });
    }
    return out;
  }
  return async function sessions() {
    if (cache && now() - cachedAt < 4000) return cache;
    const all = [...await claude().catch(() => []), ...await codex().catch(() => [])].sort((a, b) => b.lastActivity - a.lastActivity);
    cache = { sessions: all, active: all.filter(s => s.state === "working" || s.state === "waiting").length };
    cachedAt = now();
    return cache;
  };
}

/* ---------------------------------------------------------------- approvals */

export function createApprovals({ timeoutMs = APPROVAL_TIMEOUT_MS, onChange = () => {} } = {}) {
  const pending = new Map();
  function summarize(input) {
    if (!input || typeof input !== "object") return "";
    const v = input.command ?? input.file_path ?? input.path ?? input.url ?? input.pattern ?? input.description ?? JSON.stringify(input);
    return str(String(v), 400);
  }
  return {
    list: () => [...pending.values()].map(({ resolve, timer, ...item }) => item),
    request(body) {
      const id = randomBytes(8).toString("hex");
      const item = { id, tool: str(body?.tool_name, 60) || "Tool", detail: summarize(body?.tool_input),
        project: basename(str(body?.cwd, 400) || "") || "", source: str(body?.source, 30) || "Claude Code", at: Date.now() };
      return new Promise(resolve => {
        const timer = setTimeout(() => { pending.delete(id); onChange(); resolve("ask"); }, timeoutMs);
        timer.unref?.();
        pending.set(id, { ...item, resolve, timer });
        onChange();
      });
    },
    decide(id, decision) {
      const item = pending.get(id);
      if (!item) return false;
      clearTimeout(item.timer); pending.delete(id);
      item.resolve(decision === "allow" ? "allow" : "deny");
      onChange();
      return true;
    },
    clear() { for (const id of [...pending.keys()]) this.decide(id, "deny"); },
  };
}

/* ---------------------------------------------------------------- validation */

function cleanStep(s) {
  if (!s || !STEP_TYPES.includes(s.type)) return null;
  switch (s.type) {
    case "launch": return typeof s.id === "string" && s.id.length <= 600 ? { type: "launch", id: s.id, name: str(s.name, 80) } : null;
    case "control": { const c = validateControl(s.verb, s.value ?? null); return c.ok ? { type: "control", verb: c.verb, ...(c.value !== null && c.value !== undefined ? { value: c.value } : {}) } : null; }
    case "link": return httpUrl(s.url) ? { type: "link", url: httpUrl(s.url) } : null;
    case "keys": return parseCombo(s.combo) ? { type: "keys", combo: s.combo.toLowerCase() } : null;
    case "text": return str(s.text, 2000) ? { type: "text", text: str(s.text, 2000) } : null;
    case "wait": { const ms = Math.round(Number(s.ms)); return ms > 0 ? { type: "wait", ms: Math.min(ms, MAX_WAIT_MS) } : null; }
  }
  return null;
}

export function cleanDeck(body) {
  if (!Array.isArray(body?.buttons)) throw bad("Deck needs a buttons list.");
  return { buttons: body.buttons.slice(0, MAX_DECK_BUTTONS).map((b, i) => {
    const steps = Array.isArray(b?.steps) ? b.steps.slice(0, MAX_STEPS).map(cleanStep) : [];
    if (!steps.length || steps.some(s => !s)) throw bad(`Button ${i + 1} has an invalid or empty step.`);
    return { id: typeof b.id === "string" && /^[\w-]{1,40}$/.test(b.id) ? b.id : `d-${randomBytes(4).toString("hex")}`, label: str(b.label, 40) || "Macro",
      color: /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : "#b4edcc", steps };
  }) };
}

const safeTokenEqual = (a, b) => typeof a === "string" && typeof b === "string" && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/* ---------------------------------------------------------------- hub */

export function createHub({ storePath = null, provider, findApp = async () => null, listApps = async () => [], allowDestructive = true,
  fetchImpl = fetch, keys = createKeySender(), aiSessions = createAiSessions(), broadcast = () => {} } = {}) {
  let store = null, saving = Promise.resolve();
  const stats = createStats({ statsProvider: provider?.systemStats ? () => provider.systemStats() : null });
  const events = [];
  const pushEvent = (e) => { events.push({ id: randomBytes(6).toString("hex"), at: Date.now(), ...e }); while (events.length > 40) events.shift(); broadcast(); };
  const approvals = createApprovals({ onChange: broadcast });
  const cache = new Map();
  async function cached(key, ms, fn) {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < ms) return hit.value;
    const value = await fn();
    cache.set(key, { at: Date.now(), value });
    return value;
  }

  async function load() {
    if (store) return store;
    let saved = {};
    if (storePath) { try { saved = JSON.parse(await readFile(storePath, "utf8")); } catch { /* first run */ } }
    const base = DEFAULT_STORE();
    store = { ...base, ...saved, settings: { ...base.settings, ...(saved.settings || {}) } };
    if (!saved.webhookToken) await save();
    return store;
  }
  function save() {
    if (!storePath) return Promise.resolve();
    saving = saving.then(async () => {
      await mkdir(dirname(storePath), { recursive: true });
      await writeFile(storePath, JSON.stringify(store, null, 2), { mode: 0o600 });
    }).catch(() => {});
    return saving;
  }

  async function runStep(step) {
    if (step.type === "wait") await new Promise(r => setTimeout(r, step.ms));
    else if (step.type === "control") {
      if (isDestructiveVerb(step.verb) && !allowDestructive) throw bad("Power actions are disabled on this PC.", 403);
      await provider.control(step.verb, step.value ?? null);
    } else if (step.type === "link") {
      if (typeof provider.openLink !== "function") throw bad("Opening links is unavailable on this PC.", 501);
      await provider.openLink(linkApp(step.url, "Link"));
    } else if (step.type === "launch") {
      const app = await findApp(step.id);
      if (!app) throw bad(`App not found: ${step.name || step.id}`, 404);
      if (app.source === "link") await provider.openLink(app);
      else if (app.source === "folder") await provider.openFolder(app);
      else await provider.launchApp(app);
    } else if (step.type === "keys") await keys.combo(step.combo);
    else if (step.type === "text") await keys.text(step.text);
  }

  async function runDeck(id) {
    const s = await load();
    const button = s.deck.buttons.find(b => b.id === id);
    if (!button) throw bad("Unknown deck button.", 404);
    for (const step of button.steps) await runStep(step);
    return { ok: true, id };
  }

  async function runVoice(text) {
    const s = await load();
    const apps = (await listApps().catch(() => [])).filter(a => a && typeof a.name === "string").slice(0, 500);
    const action = parseVoice(text, { deck: s.deck.buttons, apps });
    if (!action) return { ok: false, heard: String(text ?? "").slice(0, 200), message: "I didn't catch a command I know. Try \"volume 40\", \"open Spotify\" or a deck button name." };
    if (action.type === "deck") await runDeck(action.id); else await runStep(action);
    const said = { control: `Done: ${action.verb}${action.value !== undefined ? ` ${action.value}` : ""}`, deck: `Ran ${action.label}`, launch: `Opening ${action.name}`,
      link: `Opening ${action.url}`, keys: `Pressed ${action.combo}`, text: "Typed it" }[action.type];
    return { ok: true, heard: String(text).slice(0, 200), message: said, action: action.type };
  }

  async function weather() {
    const { settings } = await load();
    if (!Number.isFinite(settings.lat) || !Number.isFinite(settings.lon)) return { configured: false };
    return cached(`w:${settings.lat},${settings.lon}`, 10 * 60_000, async () => {
      const u = `https://api.open-meteo.com/v1/forecast?latitude=${settings.lat}&longitude=${settings.lon}&current=temperature_2m,weather_code,wind_speed_10m,relative_humidity_2m&daily=temperature_2m_max,temperature_2m_min,weather_code&timezone=auto&forecast_days=4`;
      const r = await fetchImpl(u, { signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw bad("Weather service unavailable.", 502);
      const j = await r.json();
      return { configured: true, city: settings.city, current: j.current, daily: j.daily };
    });
  }

  async function geocode(city) {
    const r = await fetchImpl(`https://geocoding-api.open-meteo.com/v1/search?count=1&name=${encodeURIComponent(city)}`, { signal: AbortSignal.timeout(8000) });
    const j = r.ok ? await r.json() : {};
    const hit = j.results?.[0];
    if (!hit) throw bad("City not found.", 404);
    return { city: `${hit.name}${hit.country ? ", " + hit.country : ""}`, lat: hit.latitude, lon: hit.longitude };
  }

  async function github() {
    const { settings } = await load();
    return cached(`gh:${settings.githubRepos.join(",")}`, 2 * 60_000, async () => {
      const repos = await Promise.all(settings.githubRepos.map(async (repo) => {
        try {
          const r = await fetchImpl(`https://api.github.com/repos/${repo}/actions/runs?per_page=1`, { headers: { accept: "application/vnd.github+json", "user-agent": "Pairy" }, signal: AbortSignal.timeout(8000) });
          if (!r.ok) return { repo, error: r.status === 404 ? "not found" : `HTTP ${r.status}` };
          const run = (await r.json()).workflow_runs?.[0];
          return run ? { repo, name: str(run.name, 80), branch: str(run.head_branch, 60), status: run.status, conclusion: run.conclusion, url: run.html_url, at: run.updated_at } : { repo, status: "none" };
        } catch { return { repo, error: "unreachable" }; }
      }));
      return { repos };
    });
  }

  async function haRequest(path, init = {}) {
    const { homeAssistant: ha } = await load();
    if (!ha.url || !ha.token) throw bad("Set up Home Assistant first.", 409);
    const r = await fetchImpl(new URL(path, ha.url), { ...init, headers: { authorization: `Bearer ${ha.token}`, "content-type": "application/json" }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw bad(`Home Assistant answered ${r.status}.`, 502);
    return r.json();
  }

  const hasOnly = (body, keysAllowed) => Object.keys(body).every(k => keysAllowed.includes(k));

  return {
    approvals, load,
    /** Routes reachable without a phone session. Returns true when handled. */
    async handlePublic({ req, res, path, url, local, sendJson, readJsonBody }) {
      if (path === "/api/hub/approvals/request" && req.method === "POST") {
        if (!local || req.headers["x-pairy-hook"] !== "1" || req.headers.origin) { sendJson(res, 403, { error: "Approvals come from a local hook." }); return true; }
        const body = await readJsonBody(req);
        req.setTimeout(APPROVAL_TIMEOUT_MS + 10_000); // the body-read idle limit would cut the long poll
        const s = await load();
        if (!s.settings.approvals) { sendJson(res, 200, { decision: "ask" }); return true; }
        pushEvent({ kind: "approval", title: `${str(body.tool_name, 60) || "Tool"} needs approval` });
        const decision = await approvals.request(body);
        sendJson(res, 200, { decision });
        return true;
      }
      const hook = path.match(/^\/api\/hub\/hook\/([\w-]{1,40})$/);
      if (hook && req.method === "POST") {
        const s = await load();
        const token = req.headers["x-pairy-token"] || url.searchParams.get("token");
        if (!safeTokenEqual(token, s.webhookToken)) { sendJson(res, 401, { error: "bad token" }); return true; }
        const body = await readJsonBody(req);
        const entry = { name: hook[1], value: body.value === undefined ? null : str(String(body.value), 120), text: str(body.text, 300), at: Date.now() };
        s.webhooks[hook[1]] = entry;
        const names = Object.keys(s.webhooks); if (names.length > 40) delete s.webhooks[names[0]];
        await save();
        if (body.notify || entry.text) pushEvent({ kind: "webhook", title: entry.text || `${entry.name}: ${entry.value}` });
        else broadcast();
        sendJson(res, 200, { ok: true });
        return true;
      }
      return false;
    },
    /** Routes for paired phones. Returns true when handled. */
    async handle({ req, res, path, url, sendJson, readJsonBody }) {
      if (!path.startsWith("/api/hub/")) return false;
      const s = await load();
      const route = path.slice("/api/hub/".length);
      const reply = (body, status = 200) => { sendJson(res, status, body); return true; };
      const m = req.method;

      if (route === "overview" && m === "GET") {
        const [pc, ai] = await Promise.all([stats(), aiSessions().catch(() => ({ sessions: [], active: 0 }))]);
        return reply({ pc, ai: { active: ai.active, total: ai.sessions.length }, approvals: approvals.list().length,
          events: events.slice(-10), webhooks: Object.values(s.webhooks), settings: s.settings });
      }
      if (route === "events" && m === "GET") {
        const since = Number(url.searchParams.get("since")) || 0;
        return reply({ events: events.filter(e => e.at > since), approvals: approvals.list() });
      }
      if (route === "ai" && m === "GET") return reply({ ...(await aiSessions()), approvals: approvals.list(), approvalsEnabled: s.settings.approvals });
      if (route === "approvals" && m === "GET") return reply({ approvals: approvals.list() });
      const dec = route.match(/^approvals\/([a-f0-9]{16})$/);
      if (dec && m === "POST") {
        const body = await readJsonBody(req);
        if (!["allow", "deny"].includes(body.decision)) return reply({ error: "decision must be allow or deny" }, 400);
        const ok = approvals.decide(dec[1], body.decision);
        return reply(ok ? { ok } : { error: "That request already ended." }, ok ? 200 : 404);
      }

      if (route === "deck" && m === "GET") return reply(s.deck);
      if (route === "deck" && m === "PUT") { s.deck = cleanDeck(await readJsonBody(req)); await save(); return reply(s.deck); }
      if (route === "deck/run" && m === "POST") { const body = await readJsonBody(req); return reply(await runDeck(String(body.id || ""))); }
      if (route === "presets" && m === "GET") return reply({ packs: Object.entries(PRESET_PACKS).map(([id, p]) => ({ id, name: p.name, count: p.buttons.length })) });
      if (route === "presets/apply" && m === "POST") {
        const body = await readJsonBody(req);
        const pack = Object.hasOwn(PRESET_PACKS, body.pack) ? PRESET_PACKS[body.pack] : null;
        if (!pack) return reply({ error: "Unknown pack." }, 404);
        const have = new Set(s.deck.buttons.map(b => b.id));
        const add = pack.buttons.filter(b => !have.has(b.id));
        if (s.deck.buttons.length + add.length > MAX_DECK_BUTTONS) return reply({ error: `The deck holds ${MAX_DECK_BUTTONS} buttons. Delete some macros first.` }, 400);
        s.deck = cleanDeck({ buttons: [...s.deck.buttons, ...add] }); await save();
        return reply({ added: add.length, deck: s.deck });
      }
      if (route === "voice" && m === "POST") { const body = await readJsonBody(req); return reply(await runVoice(body.text)); }
      if (route === "keys" && m === "POST") {
        const body = await readJsonBody(req);
        if (body.combo) await keys.combo(body.combo); else if (body.text) await keys.text(body.text); else return reply({ error: "combo or text required" }, 400);
        return reply({ ok: true });
      }

      if (route === "board" && m === "GET") return reply({ board: s.board, types: WIDGET_TYPES });
      if (route === "board" && m === "PUT") { s.board = cleanBoard(await readJsonBody(req)); await save(); return reply({ board: s.board }); }

      if (route === "notes" && m === "GET") return reply({ notes: s.notes, radio: s.radio });
      if (route === "notes" && m === "PUT") {
        const body = await readJsonBody(req);
        if (body.notes) s.notes = { text: str(body.notes.text, MAX_NOTES),
          checklist: (Array.isArray(body.notes.checklist) ? body.notes.checklist : []).slice(0, MAX_CHECKLIST).map(i => ({ text: str(i?.text, 200), done: Boolean(i?.done) })).filter(i => i.text) };
        if (body.radio) s.radio = { stations: (Array.isArray(body.radio.stations) ? body.radio.stations : []).slice(0, MAX_STATIONS)
          .map(st => ({ name: str(st?.name, 60) || "Station", url: httpUrl(st?.url) })).filter(st => st.url?.startsWith("https:")) };
        await save();
        return reply({ notes: s.notes, radio: s.radio });
      }

      if (route === "settings" && m === "GET") return reply({ settings: s.settings, webhookToken: s.webhookToken, homeAssistant: { url: s.homeAssistant.url, entities: s.homeAssistant.entities, configured: Boolean(s.homeAssistant.token) } });
      if (route === "settings" && m === "PUT") {
        const body = await readJsonBody(req);
        if (!hasOnly(body, ["city", "idleMinutes", "githubRepos", "approvals"])) return reply({ error: "unknown setting" }, 400);
        if (typeof body.city === "string") {
          if (body.city.trim()) Object.assign(s.settings, await geocode(body.city.trim().slice(0, 80)));
          else Object.assign(s.settings, { city: "", lat: null, lon: null });
        }
        if (body.idleMinutes !== undefined) s.settings.idleMinutes = Math.max(0, Math.min(60, Math.round(Number(body.idleMinutes) || 0)));
        if (Array.isArray(body.githubRepos)) s.settings.githubRepos = body.githubRepos.map(r => str(r, 100).trim()).filter(r => /^[\w.-]+\/[\w.-]+$/.test(r)).slice(0, MAX_REPOS);
        if (typeof body.approvals === "boolean") s.settings.approvals = body.approvals;
        await save(); cache.clear();
        return reply({ settings: s.settings });
      }
      if (route === "webhook-token/rotate" && m === "POST") { s.webhookToken = randomBytes(18).toString("hex"); await save(); return reply({ webhookToken: s.webhookToken }); }
      if (route === "webhooks/clear" && m === "POST") { s.webhooks = {}; await save(); return reply({ ok: true }); }

      if (route === "weather" && m === "GET") return reply(await weather());
      if (route === "github" && m === "GET") return reply(await github());

      if (route === "ha" && m === "PUT") {
        const body = await readJsonBody(req);
        const haUrl = body.url ? httpUrl(body.url) : "";
        if (body.url && !haUrl) return reply({ error: "Enter the Home Assistant address, e.g. http://homeassistant.local:8123" }, 422);
        s.homeAssistant = { url: haUrl || "", token: typeof body.token === "string" && body.token ? body.token.slice(0, 600) : s.homeAssistant.token,
          entities: (Array.isArray(body.entities) ? body.entities : []).map(e => str(e, 100).trim()).filter(e => /^[a-z_]+\.[\w]+$/.test(e)).slice(0, MAX_HA_ENTITIES) };
        if (!haUrl) s.homeAssistant.token = "";
        await save(); cache.clear();
        return reply({ ok: true });
      }
      if (route === "ha/states" && m === "GET") {
        if (!s.homeAssistant.url || !s.homeAssistant.token) return reply({ configured: false, entities: [] });
        const entities = await Promise.all(s.homeAssistant.entities.map(async id => {
          try { const e = await haRequest(`/api/states/${id}`); return { id, name: str(e.attributes?.friendly_name, 80) || id, state: str(e.state, 40), unit: str(e.attributes?.unit_of_measurement, 12) }; }
          catch (error) { return { id, name: id, state: "unavailable", error: error.message }; }
        }));
        return reply({ configured: true, entities });
      }
      if (route === "ha/toggle" && m === "POST") {
        const body = await readJsonBody(req);
        if (!s.homeAssistant.entities.includes(body.entity)) return reply({ error: "Unknown entity." }, 404);
        await haRequest("/api/services/homeassistant/toggle", { method: "POST", body: JSON.stringify({ entity_id: body.entity }) });
        return reply({ ok: true });
      }
      return reply({ error: "not found" }, 404);
    },
  };
}
