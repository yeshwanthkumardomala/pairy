// Pairy Hub oracle: auth boundaries, approvals round trip, deck validation and
// execution, webhooks, notes, settings, key-combo allowlist and AI session parsing.
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createChecker } from "./lib/assert.mjs";
import { createApp } from "../server.js";
import { createWindowsProvider } from "../src/platform/windows.js";
import { createConfigStore } from "../src/config.js";
import { parseCombo, cleanDeck, cleanBoard, createKeySender, createAiSessions, parseVoice, PRESET_PACKS, WIDGET_TYPES } from "../src/hub.js";
import { CATALOG, TEMPLATES } from "../public/board.js";

const t = createChecker("hub");
const PIN = "551177";

/* -------- pure helpers */
t.deepEqual(parseCombo("Ctrl+Shift+T"), { mods: ["ctrl", "shift"], key: "t" }, "combo parsed and normalized");
t.deepEqual(parseCombo("cmd+l"), { mods: ["win"], key: "l" }, "cmd maps to the Windows key");
for (const bad of ["", "ctrl+", "ctrl+'", "ctrl+a;calc", "hyper+a", "ctrl+shift+alt+win+ctrl+a+b", "a".repeat(41), "ctrl+$(x)", null])
  t.equal(parseCombo(bad), null, `combo rejected: ${JSON.stringify(bad)}`);
t.throws(() => cleanDeck({ buttons: [{ label: "x", steps: [{ type: "shell", cmd: "calc" }] }] }), "unknown step types rejected");
t.throws(() => cleanDeck({ buttons: [{ label: "x", steps: [{ type: "link", url: "javascript:alert(1)" }] }] }), "unsafe links rejected");
t.throws(() => cleanDeck({ buttons: [{ label: "x", steps: [{ type: "control", verb: "volume-set", value: 900 }] }] }), "out-of-range control rejected");
t.equal(cleanDeck({ buttons: [{ label: "W", steps: [{ type: "wait", ms: 999999 }] }] }).buttons[0].steps[0].ms, 10000, "waits are capped");

t.throws(() => cleanBoard({ pages: [] }), "board needs a page");
t.throws(() => cleanBoard({ pages: [{ widgets: [{ type: "iframe" }] }] }), "unknown widgets rejected");
const cb = cleanBoard({ pages: [{ name: "x".repeat(50), widgets: [{ type: "cpu", w: 99, h: -2, config: { combo: "a", "bad key": 1, nested: {} } }] }] });
t.equal(cb.pages[0].widgets[0].w, 6, "width clamped to the grid");
t.equal(cb.pages[0].widgets[0].h, 1, "height clamped");
t.deepEqual(cb.pages[0].widgets[0].config, { combo: "a" }, "config keeps only simple fields");
t.ok(/^w-/.test(cb.pages[0].widgets[0].id), "missing widget ids generated");
t.deepEqual(Object.keys(CATALOG).sort(), [...WIDGET_TYPES].sort(), "phone catalog and host allowlist match");
for (const [key, [, pages]] of Object.entries(TEMPLATES)) t.ok(cleanBoard({ pages }).pages[0].widgets.length === pages[0].widgets.length, `template ${key} is valid`);

const keyCalls = [];
const winKeys = createKeySender({ os: "win32", exec: async (file, args) => { keyCalls.push({ file, args }); return ""; } });
await winKeys.combo("ctrl+shift+esc");
t.equal(keyCalls[0].file, "powershell.exe", "Windows keys use PowerShell");
t.ok(keyCalls[0].args.at(-1).endsWith("'^+{ESC}' '0' '0'"), "SendKeys receives only translated allowlisted tokens");
await winKeys.text("it's 50% (ok)");
t.ok(!keyCalls[1].args.at(-1).includes("it's"), "typed text is base64-encoded, never spliced into the script");
const linuxCalls = [];
await createKeySender({ os: "linux", exec: async (file, args) => { linuxCalls.push({ file, args }); return ""; } }).combo("win+d");
t.deepEqual(linuxCalls[0], { file: "xdotool", args: ["key", "--clearmodifiers", "super+d"] }, "Linux keys use xdotool argv");

/* -------- AI session discovery */
const home = await mkdtemp(join(tmpdir(), "pairy-home-"));
await mkdir(join(home, ".claude", "projects", "-work-pairy"), { recursive: true });
await writeFile(join(home, ".claude", "projects", "-work-pairy", "s.jsonl"), [
  JSON.stringify({ type: "user", cwd: "/work/pairy", message: { role: "user", content: "hi" } }),
  "not json",
  JSON.stringify({ type: "assistant", cwd: "/work/pairy", message: { model: "claude-opus-5-5", stop_reason: "tool_use", usage: { input_tokens: 1000, output_tokens: 200 }, content: [{ type: "tool_use", name: "Bash" }] } }),
].join("\n"));
const ai = await createAiSessions({ home })();
t.equal(ai.sessions.length, 1, "Claude Code session found");
t.equal(ai.sessions[0].project, "pairy", "project name from cwd");
t.equal(ai.sessions[0].state, "working", "recent tool use reads as working");
t.equal(ai.sessions[0].lastTool, "Bash", "last tool reported");
t.equal(ai.active, 1, "active count");
await rm(home, { recursive: true, force: true });

/* -------- HTTP surface */
// Creative deck packs and Tara voice commands
for (const [key, pack] of Object.entries(PRESET_PACKS)) t.ok(cleanDeck({ buttons: pack.buttons }).buttons.length === pack.buttons.length, `preset pack ${key} passes deck validation`);
t.ok(PRESET_PACKS.blender.buttons.some(b => b.steps[0].combo === "f12") && PRESET_PACKS.davinci.buttons.some(b => b.steps[0].combo === "shift+8"), "Blender and DaVinci packs ship their key combos");
const vdeck = PRESET_PACKS.blender.buttons, vapps = [{ id: "app1", name: "Spotify" }];
const say = (x) => parseVoice(x, { deck: vdeck, apps: vapps });
t.deepEqual(say("Hey Tara, set the volume to 40 percent"), { type: "control", verb: "volume-set", value: 40 }, "voice: volume level");
t.deepEqual(say("tara volume to 400"), { type: "control", verb: "volume-set", value: 100 }, "voice: volume clamped");
t.deepEqual(say("Okay Tara pause"), { type: "control", verb: "media-play-pause" }, "voice: media toggle");
t.deepEqual(say("next song"), { type: "control", verb: "media-next" }, "voice: next track");
t.deepEqual(say("open spotify"), { type: "launch", id: "app1", name: "Spotify" }, "voice: open an installed app");
t.deepEqual(say("open github dot com"), { type: "link", url: "https://github.com" }, "voice: open a site");
t.deepEqual(say("press control shift t"), { type: "keys", combo: "control+shift+t" }, "voice: key combo");
t.equal(say("press control shift nonsense"), null, "voice: invalid combo rejected");
t.deepEqual(say("type hello there"), { type: "text", text: "hello there" }, "voice: type text");
t.deepEqual(say("render image"), { type: "deck", id: "bl-render", label: "Render image" }, "voice: deck button by name");
t.equal(say("shut down the computer"), null, "voice: power actions are not reachable by voice");
t.equal(say("rm -rf /"), null, "voice: arbitrary text is not a command");

const controls = [], launches = [];
const provider = createWindowsProvider({ helperPath: "H.exe", exec: async (file, args) => {
  if (file === "H.exe") { if (args[0] === "control") controls.push(args.slice(1)); return { stdout: "" }; }
  const script = args[args.length - 1];
  if (script.includes("MainWindowHandle")) return { stdout: "[]" };
  if (script.includes("WScript.Shell") && script.includes("Start Menu")) return { stdout: JSON.stringify([{ name: "Notepad", target: "C:\\Windows\\notepad.exe", args: "", icon: "", source: "startmenu" }]) };
  if (script.includes("Start-Process") || script.includes("notepad")) launches.push(script);
  return { stdout: '{"cpu":12,"memTotal":100,"memFree":40,"battery":80,"charging":true}' };
} });
const dir = await mkdtemp(join(tmpdir(), "pairy-hub-"));
const configStore = createConfigStore({ path: join(dir, "config.json") });
const app = await createApp({ provider, configStore, pin: PIN, trustLoopback: false, hostName: "Hub PC" });
await new Promise(r => app.server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${app.server.address().port}`;
let cookie = "";
async function call(path, { method = "GET", body, headers = {}, auth = true, origin = base } = {}) {
  const h = { ...headers };
  if (body !== undefined) h["content-type"] = "application/json";
  if (origin) h.origin = origin;
  if (auth && cookie) h.cookie = cookie;
  const res = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = res.headers.get("set-cookie"); if (sc) cookie = sc.split(";")[0];
  let json = null; try { json = await res.json(); } catch { /* none */ }
  return { status: res.status, json };
}
try {
  t.equal((await call("/api/hub/overview", { auth: false })).status, 401, "hub requires pairing");
  t.equal((await call("/api/auth", { method: "POST", body: { pin: PIN } })).status, 200, "paired");
  const o = await call("/api/hub/overview");
  t.equal(o.status, 200, "overview loads");
  t.ok(o.json.pc.cores > 0 && o.json.pc.memory.totalGb > 0, "PC stats present");
  t.equal(o.json.pc.battery, 80, "provider battery merged into stats");
  t.equal((await call("/api/hub/overview", { method: "PUT", body: {}, origin: "http://evil.example" })).status, 403, "cross-origin writes refused");

  // Approvals: hook is loopback-only, needs its header, and refuses browser origins.
  t.equal((await call("/api/hub/approvals/request", { method: "POST", body: {}, auth: false, origin: null })).status, 403, "hook header required");
  t.equal((await call("/api/hub/approvals/request", { method: "POST", body: {}, auth: false, headers: { "x-pairy-hook": "1" } })).status, 403, "browser origins cannot raise approvals");
  const pending = call("/api/hub/approvals/request", { method: "POST", auth: false, origin: null, headers: { "x-pairy-hook": "1" },
    body: { tool_name: "Bash", tool_input: { command: "rm -rf build" }, cwd: "/work/pairy" } });
  let list; for (let i = 0; i < 40 && !(list = (await call("/api/hub/approvals")).json.approvals).length; i++) await new Promise(r => setTimeout(r, 25));
  t.equal(list.length, 1, "approval visible to the phone");
  t.equal(list[0].detail, "rm -rf build", "command shown for review");
  t.equal((await call(`/api/hub/approvals/${list[0].id}`, { method: "POST", body: { decision: "maybe" } })).status, 400, "decision validated");
  t.equal((await call(`/api/hub/approvals/${list[0].id}`, { method: "POST", body: { decision: "allow" } })).json.ok, true, "phone allows");
  t.equal((await pending).json.decision, "allow", "hook receives the phone's decision");
  t.equal((await call(`/api/hub/approvals/${list[0].id}`, { method: "POST", body: { decision: "deny" } })).status, 404, "decision cannot be replayed");

  // The real hook script translates the decision for Claude Code.
  const hook = spawn(process.execPath, [fileURLToPath(new URL("../src/pairy-claude-hook.mjs", import.meta.url))], { env: { ...process.env, PAIRY_PORT: String(app.server.address().port) } });
  let hookOut = ""; hook.stdout.on("data", d => { hookOut += d; });
  hook.stdin.end(JSON.stringify({ tool_name: "Write", tool_input: { file_path: "/tmp/x" }, cwd: "/w" }));
  for (let i = 0; i < 200 && !(list = (await call("/api/hub/approvals")).json.approvals).length; i++) await new Promise(r => setTimeout(r, 25));
  t.equal(list.length, 1, "hook script raised an approval");
  if (list[0]) await call(`/api/hub/approvals/${list[0].id}`, { method: "POST", body: { decision: "deny" } });
  await new Promise(r => hook.exitCode !== null ? r() : hook.on("close", r));
  t.equal((hookOut ? JSON.parse(hookOut) : {}).hookSpecificOutput?.permissionDecision, "deny", "hook prints a PreToolUse deny");

  // Deck
  const deck = await call("/api/hub/deck");
  t.ok(deck.json.buttons.length >= 3, "starter deck present");
  t.equal((await call("/api/hub/deck", { method: "PUT", body: { buttons: [{ label: "x", steps: [{ type: "shell" }] }] } })).status, 400, "invalid deck refused");
  const saved = await call("/api/hub/deck", { method: "PUT", body: { buttons: [{ id: "m1", label: "Music", color: "#123456", steps: [{ type: "control", verb: "media-next" }, { type: "wait", ms: 5 }, { type: "control", verb: "volume-set", value: 30 }] }] } });
  t.equal(saved.json.buttons[0].steps.length, 3, "macro saved");
  t.equal((await call("/api/hub/deck/run", { method: "POST", body: { id: "m1" } })).status, 200, "macro runs");
  t.deepEqual(controls, [["media-next"], ["volume-set", "30"]], "macro steps reach the provider in order");
  t.equal((await call("/api/hub/deck/run", { method: "POST", body: { id: "nope" } })).status, 404, "unknown macro");

  // Webhooks
  const { json: settings } = await call("/api/hub/settings");
  t.ok(/^[a-f0-9]{36}$/.test(settings.webhookToken), "webhook token generated");
  t.equal((await call("/api/hub/hook/build", { method: "POST", body: { value: 1 }, auth: false, origin: null })).status, 401, "webhook needs token");
  t.equal((await call("/api/hub/hook/build", { method: "POST", body: { value: 1 }, auth: false, origin: null, headers: { "x-pairy-token": "x".repeat(36) } })).status, 401, "wrong token refused");
  t.equal((await call("/api/hub/hook/build", { method: "POST", auth: false, origin: null, headers: { "x-pairy-token": settings.webhookToken }, body: { value: 42, text: "Build finished" } })).status, 200, "webhook accepted");
  const after = await call("/api/hub/overview");
  t.equal(after.json.webhooks[0].value, "42", "webhook value on dashboard");
  t.ok(after.json.events.some(e => e.title === "Build finished"), "webhook notification queued");

  // Notes, radio, settings
  const notes = await call("/api/hub/notes", { method: "PUT", body: { notes: { text: "hello", checklist: [{ text: "ship", done: true }, { text: "" }] }, radio: { stations: [{ name: "a", url: "http://insecure" }, { name: "b", url: "https://ok.example/s" }] } } });
  t.equal(notes.json.notes.checklist.length, 1, "empty checklist items dropped");
  t.deepEqual(notes.json.radio.stations.map(s => s.name), ["b"], "only https radio streams kept");
  t.equal((await call("/api/hub/settings", { method: "PUT", body: { evil: 1 } })).status, 400, "unknown settings refused");
  const s2 = await call("/api/hub/settings", { method: "PUT", body: { idleMinutes: 999, githubRepos: ["a/b", "bad repo", "c/d"], approvals: false } });
  t.equal(s2.json.settings.idleMinutes, 60, "idle minutes clamped");
  t.deepEqual(s2.json.settings.githubRepos, ["a/b", "c/d"], "repo names validated");
  t.equal((await call("/api/hub/approvals/request", { method: "POST", auth: false, origin: null, headers: { "x-pairy-hook": "1" }, body: { tool_name: "Bash" } })).json.decision, "ask", "approvals off falls back to the PC prompt");
  t.equal((await call("/api/hub/ha", { method: "PUT", body: { url: "javascript:x" } })).status, 422, "Home Assistant address validated");
  t.equal((await call("/api/hub/ha/toggle", { method: "POST", body: { entity: "light.x" } })).status, 404, "only configured entities toggle");

  // Board
  t.equal((await call("/api/hub/board")).json.board, null, "no board until the phone saves one");
  t.equal((await call("/api/hub/board", { method: "PUT", body: { pages: [{ widgets: [{ type: "script" }] }] } })).status, 400, "invalid board refused");
  const savedBoard = await call("/api/hub/board", { method: "PUT", body: { pages: [{ name: "Desk", widgets: [{ id: "w-1", type: "clock", w: 2, h: 1 }, { id: "w-2", type: "quick-key", w: 1, h: 1, config: { combo: "ctrl+s" } }] }] } });
  t.equal(savedBoard.json.board.pages[0].widgets.length, 2, "board saved");

  // Packs + voice over HTTP
  const packs = await call("/api/hub/presets");
  t.ok(packs.json.packs.some(p => p.id === "blender") && packs.json.packs.some(p => p.id === "davinci"), "presets listed");
  t.equal((await call("/api/hub/presets/apply", { method: "POST", body: { pack: "nope" } })).status, 404, "unknown pack refused");
  const applied = await call("/api/hub/presets/apply", { method: "POST", body: { pack: "blender" } });
  t.equal(applied.json.added, PRESET_PACKS.blender.buttons.length, "pack applied to the deck");
  t.equal((await call("/api/hub/presets/apply", { method: "POST", body: { pack: "blender" } })).json.added, 0, "pack applies once");
  const before = controls.length;
  const spoke = await call("/api/hub/voice", { method: "POST", body: { text: "Hey Tara, volume 55" } });
  t.ok(spoke.json.ok && controls.length === before + 1 && controls.at(-1).join(" ") === "volume-set 55", "voice command reaches the PC");
  const lost = await call("/api/hub/voice", { method: "POST", body: { text: "gibberish words" } });
  t.ok(lost.status === 200 && lost.json.ok === false && controls.length === before + 1, "unknown voice command does nothing");

  // Persistence across restarts
  const app2 = await createApp({ provider, configStore, pin: PIN, trustLoopback: true, hostName: "Hub PC" });
  t.equal((await app2.hubFeatures.load()).deck.buttons[0].label, "Music", "hub state persists");
  t.equal((await app2.hubFeatures.load()).board.pages[0].widgets[1].config.combo, "ctrl+s", "board persists");
  app2.server.close();
} finally {
  app.hub.close(); app.inputHub.close(); app.server.closeAllConnections();
  await new Promise(r => app.server.close(r));
  await rm(dir, { recursive: true, force: true });
}
t.done("hub verification passed");
