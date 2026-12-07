/**
 * Live Screen: JPEG frames of the PC's primary display plus absolute pointer control.
 *
 * Windows keeps one PowerShell worker alive (capture with GDI, JPEG encode, SetCursorPos and
 * mouse_event). Linux uses grim for frames and xdotool for the pointer when they are installed.
 * Nothing from a request is ever put into a command line or a script: the worker receives only
 * integers from a fixed command grammar, one per line on stdin.
 */

import { spawn as spawnProcess, execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createInterface } from "node:readline";
import { platform } from "node:os";

const fail = (message, status = 400) => Object.assign(new Error(message), { status });

export const WIDTHS = [480, 640, 800, 960, 1280, 1600];
export const FRAME_CACHE_MS = 70;
const MAX_QUEUE = 40;
const COORD = 10000;

/** Parse the query of a frame request; anything unusual falls back to safe defaults. */
export function frameOptions(params) {
  const width = Number(params.get("w")), quality = Number(params.get("q"));
  const since = params.get("since") || "";
  return {
    width: WIDTHS.includes(width) ? width : 960,
    quality: Number.isInteger(quality) && quality >= 25 && quality <= 90 ? quality : 55,
    since: /^[0-9a-f]{12}$/.test(since) ? since : "",
  };
}

/** Strict pointer protocol: only these shapes are ever accepted. */
export function validatePointer(message) {
  if (!message || typeof message !== "object" || Array.isArray(message)) return null;
  const keys = Object.keys(message), exact = (...want) => keys.length === want.length && want.every((k) => Object.hasOwn(message, k));
  const unit = (n) => Number.isInteger(n) && n >= 0 && n <= COORD;
  const buttons = ["left", "right"];
  if (message.action === "move" && exact("action", "x", "y") && unit(message.x) && unit(message.y)) return { action: "move", x: message.x, y: message.y };
  if ((message.action === "down" || message.action === "up") && exact("action", "button") && buttons.includes(message.button)) return { action: message.action, button: message.button };
  if (message.action === "click" && exact("action", "button", "x", "y") && buttons.includes(message.button) && unit(message.x) && unit(message.y)) return { action: "click", button: message.button, x: message.x, y: message.y };
  if (message.action === "scroll" && exact("action", "steps") && Number.isInteger(message.steps) && message.steps !== 0 && Math.abs(message.steps) <= 20) return { action: "scroll", steps: message.steps };
  return null;
}

/* ------------------------------------------------------------------ Windows worker */

export const WINDOWS_SCRIPT = String.raw`$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class PairyLive {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, int data, UIntPtr extra);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int index);
}
'@
[void][PairyLive]::SetProcessDPIAware()
$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
function Send-Frame([int]$width, [int]$quality) {
  $sw = [PairyLive]::GetSystemMetrics(0); $sh = [PairyLive]::GetSystemMetrics(1)
  $full = New-Object System.Drawing.Bitmap $sw, $sh
  try {
    $g = [System.Drawing.Graphics]::FromImage($full)
    try { $g.CopyFromScreen(0, 0, 0, 0, $full.Size) } finally { $g.Dispose() }
    $tw = [Math]::Min($width, $sw); $th = [int][Math]::Max(1, [Math]::Round($sh * $tw / $sw))
    $small = New-Object System.Drawing.Bitmap $tw, $th
    try {
      $g2 = [System.Drawing.Graphics]::FromImage($small)
      try { $g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBilinear; $g2.DrawImage($full, 0, 0, $tw, $th) } finally { $g2.Dispose() }
      $ms = New-Object System.IO.MemoryStream
      $p = New-Object System.Drawing.Imaging.EncoderParameters 1
      $p.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), ([long]$quality)
      $small.Save($ms, $codec, $p)
      [Console]::Out.WriteLine('F ' + $sw + ' ' + $sh + ' ' + [Convert]::ToBase64String($ms.ToArray()))
    } finally { $small.Dispose() }
  } finally { $full.Dispose() }
}
function Move-To([int]$x, [int]$y) {
  $sw = [PairyLive]::GetSystemMetrics(0); $sh = [PairyLive]::GetSystemMetrics(1)
  [void][PairyLive]::SetCursorPos([int][Math]::Round($x * ($sw - 1) / 10000), [int][Math]::Round($y * ($sh - 1) / 10000))
}
[Console]::Out.WriteLine('R')
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $a = $line.Split(' ')
  try {
    switch ($a[0]) {
      'F' { Send-Frame ([int]$a[1]) ([int]$a[2]) }
      'M' { Move-To ([int]$a[1]) ([int]$a[2]) }
      'D' { [PairyLive]::mouse_event($(if ($a[1] -eq 'R') { 8 } else { 2 }), 0, 0, 0, [UIntPtr]::Zero) }
      'U' { [PairyLive]::mouse_event($(if ($a[1] -eq 'R') { 16 } else { 4 }), 0, 0, 0, [UIntPtr]::Zero) }
      'S' { [PairyLive]::mouse_event(2048, 0, 0, ([int]$a[1] * 120), [UIntPtr]::Zero) }
      'Q' { exit 0 }
    }
  } catch { [Console]::Out.WriteLine('E ' + $a[0]) }
}
`;

function windowsBackend({ spawn = spawnProcess, startupMs = 15_000 } = {}) {
  let child = null, lines = null, ready = null, pending = [];
  const settle = (fn, ...args) => { const waiter = pending.shift(); if (waiter) waiter[fn](...args); };
  const rejectAll = (error) => { for (const waiter of pending.splice(0)) waiter.reject(error); };

  function start() {
    if (ready) return ready;
    ready = new Promise((resolve, reject) => {
      const encoded = Buffer.from(WINDOWS_SCRIPT, "utf16le").toString("base64");
      child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
        { windowsHide: true, shell: false, stdio: ["pipe", "pipe", "pipe"] });
      child.stderr.resume();
      child.stdin.on("error", () => {});
      lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
      const timer = setTimeout(() => { reject(fail("Live Screen could not start on this PC.", 503)); child?.kill(); }, startupMs);
      lines.on("line", (line) => {
        if (line === "R") { clearTimeout(timer); resolve(); return; }
        if (line.startsWith("F ")) {
          const [, w, h, data] = line.split(" ");
          settle("resolve", { width: Number(w), height: Number(h), jpeg: Buffer.from(data || "", "base64") });
        } else if (line.startsWith("E ")) settle("reject", fail("The PC screen can't be captured right now (it may be locked).", 503));
      });
      const gone = () => {
        clearTimeout(timer); reject(fail("Live Screen stopped on this PC.", 503));
        rejectAll(fail("Live Screen stopped on this PC.", 503)); child = null; ready = null; lines?.close();
      };
      child.once("error", gone); child.once("close", gone);
    });
    ready.catch(() => {});
    return ready;
  }
  const send = (line) => child?.stdin.writable && child.stdin.write(line + "\n");
  return {
    name: "windows",
    canControl: true,
    async frame({ width, quality }) {
      await start();
      return new Promise((resolve, reject) => {
        if (pending.length >= MAX_QUEUE) return reject(fail("Live Screen is busy.", 503));
        const timer = setTimeout(() => { reject(fail("The PC screen took too long to respond.", 504)); }, 10_000);
        pending.push({ resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
        send(`F ${width} ${quality}`);
      });
    },
    async pointer(p) {
      await start();
      if (p.action === "move") send(`M ${p.x} ${p.y}`);
      else if (p.action === "down") send(`D ${p.button === "right" ? "R" : "L"}`);
      else if (p.action === "up") send(`U ${p.button === "right" ? "R" : "L"}`);
      else if (p.action === "click") { send(`M ${p.x} ${p.y}`); send(`D ${p.button === "right" ? "R" : "L"}`); send(`U ${p.button === "right" ? "R" : "L"}`); }
      else if (p.action === "scroll") send(`S ${p.steps}`);
    },
    dispose() { try { send("Q"); child?.stdin.end(); } catch { /* already gone */ } setTimeout(() => child?.kill(), 500).unref?.(); },
  };
}

/* ------------------------------------------------------------------ Linux backend */

const run = (cmd, args, { buffer = false, timeout = 8000 } = {}) => new Promise((resolve, reject) => {
  execFile(cmd, args, { timeout, maxBuffer: 24 * 1024 * 1024, encoding: buffer ? "buffer" : "utf8", windowsHide: true },
    (error, stdout) => (error ? reject(error) : resolve(stdout)));
});

/** JPEG size of a buffer, read from its header, so the client can map taps without a decoder. */
export function jpegSize(buffer) {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return null;
  for (let i = 2; i + 9 < buffer.length;) {
    if (buffer[i] !== 0xff) { i++; continue; }
    const marker = buffer[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: buffer.readUInt16BE(i + 5), width: buffer.readUInt16BE(i + 7) };
    i += 2 + buffer.readUInt16BE(i + 2);
  }
  return null;
}

function linuxBackend({ exec = run } = {}) {
  let geometry = null, haveXdotool = null;
  async function xdotool(args) {
    if (haveXdotool === false) throw fail("Pointer control needs xdotool on this PC.", 501);
    try { const out = await exec("xdotool", args); haveXdotool = true; return out; }
    catch (error) { if (error?.code === "ENOENT") { haveXdotool = false; throw fail("Pointer control needs xdotool on this PC.", 501); } throw error; }
  }
  async function screen() {
    if (!geometry) { const [w, h] = String(await xdotool(["getdisplaygeometry"])).trim().split(" ").map(Number); geometry = { w, h }; }
    return geometry;
  }
  const mouse = (b) => (b === "right" ? "3" : "1");
  return {
    name: "linux",
    get canControl() { return haveXdotool !== false; },
    async frame({ width, quality }) {
      const scale = Math.min(1, width / 1920).toFixed(3);
      let jpeg;
      try { jpeg = await exec("grim", ["-t", "jpeg", "-q", String(quality), "-s", scale, "-"], { buffer: true }); }
      catch (error) { throw fail(error?.code === "ENOENT" ? "Live Screen on Linux needs grim (Wayland)." : "The PC screen can't be captured right now.", error?.code === "ENOENT" ? 501 : 503); }
      const size = jpegSize(jpeg) || { width, height: Math.round(width * 9 / 16) };
      return { ...size, jpeg };
    },
    async pointer(p) {
      if (p.action === "move" || p.action === "click") {
        const { w, h } = await screen();
        await xdotool(["mousemove", String(Math.round(p.x * (w - 1) / COORD)), String(Math.round(p.y * (h - 1) / COORD))]);
      }
      if (p.action === "click") await xdotool(["click", mouse(p.button)]);
      else if (p.action === "down") await xdotool(["mousedown", mouse(p.button)]);
      else if (p.action === "up") await xdotool(["mouseup", mouse(p.button)]);
      else if (p.action === "scroll") await xdotool(["click", "--repeat", String(Math.abs(p.steps)), p.steps < 0 ? "5" : "4"]);
    },
    dispose() {},
  };
}

/* ------------------------------------------------------------------ the shared service */

export function createLiveScreen({ os = platform(), backend = null, enabled = process.env.PAIRY_LIVE_SCREEN !== "0", now = Date.now } = {}) {
  const impl = !enabled ? null : backend || (os === "win32" ? windowsBackend() : os === "linux" ? linuxBackend() : null);
  const inflight = new Map();
  const cache = new Map();
  let lastActive = 0;

  async function frame(options) {
    if (!impl) throw fail("Live Screen isn't available on this PC.", 501);
    lastActive = now();
    const key = `${options.width}:${options.quality}`;
    const hit = cache.get(key);
    if (hit && now() - hit.at < FRAME_CACHE_MS) return hit.value;
    if (inflight.has(key)) return inflight.get(key);
    const job = impl.frame(options).then((raw) => {
      const value = { ...raw, tag: createHash("sha1").update(raw.jpeg).digest("hex").slice(0, 12) };
      cache.set(key, { at: now(), value });
      return value;
    }).finally(() => inflight.delete(key));
    inflight.set(key, job);
    return job;
  }
  return {
    get available() { return Boolean(impl); },
    status() { return { available: Boolean(impl), view: Boolean(impl), control: Boolean(impl?.canControl), backend: impl?.name || null, widths: WIDTHS, idleMs: lastActive ? now() - lastActive : null }; },
    frame,
    async pointer(message) {
      const checked = validatePointer(message);
      if (!checked) throw fail("Unsupported pointer action.");
      if (!impl) throw fail("Live Screen isn't available on this PC.", 501);
      if (!impl.canControl) throw fail("Pointer control isn't available on this PC.", 501);
      await impl.pointer(checked);
      return { ok: true };
    },
    dispose() { impl?.dispose?.(); cache.clear(); },
  };
}
