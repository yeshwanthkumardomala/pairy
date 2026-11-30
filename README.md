<h1 align="center">Pairy</h1>

<p align="center"><b>One phone app for your PC.</b><br>
Dock, touchpad and keyboard, live PC stats, AI coding sessions with Allow / Deny prompts, Control Deck macros,
automation, and an idle desk display. Over Wi-Fi or USB tethering. No account, no cloud.</p>

<p align="center"><a href="https://github.com/yeshwanthkumardomala/pairy/releases/latest"><b>Download</b></a> ·
<a href="#get-started">Get started</a> · <a href="#whats-inside">What's inside</a> · <a href="NOTICE">Credits</a></p>

Pairy merges the best of four projects into one app: **WinDock** (the base: secure pairing, dock, touchpad,
media, capture, files, installers), **Tara** (the "Hey Tara" voice assistant and creative-tool decks for Blender and
DaVinci Resolve), **Hubuddy** (live stats, Claude Code watcher, idle dock screen) and **PhoneBox** (AI sessions and
permission prompts, Control Deck, webhooks, Home Assistant, drag-and-drop Board with live widgets).

> **Where is everything?** Tap the **Hub** button at the top-left of the dock (or swipe up for the drawer → Hub).
> Everything beyond the plain dock lives there. It only appears when the **PC runs Pairy**; if you still have the old
> WinDock PC app installed, uninstall it and run `PairySetup.exe`.

<p align="center"><img src="docs/pairy/hub-overview.png" width="900" alt="Pairy Hub overview: CPU, memory, network, uptime, disks, weather and AI coding"></p>

## Get started

| Platform | Download |
| --- | --- |
| Android 7.0+ | **Pairy-android.apk** from the [latest release](https://github.com/yeshwanthkumardomala/pairy/releases/latest) |
| Windows 10 / 11, x64 | **PairySetup.exe** from the [latest release](https://github.com/yeshwanthkumardomala/pairy/releases/latest) |
| Linux | Run from source: `npm ci && npm start` (see [docs/WINDOCK-README.md](docs/WINDOCK-README.md#linux-preview)) |

1. **Install on your PC.** Run `PairySetup.exe`. It bundles everything it needs and adds a tray icon.
   The installer is unsigned for now, so Windows may warn: choose *More info → Run anyway*.
2. **Install on your phone.** Open `Pairy-android.apk` and allow installs from your browser or file manager.
3. **Pair.** Keep both devices on the same network (or plug in with USB tethering on). In the PC tray choose
   **Pair a phone securely**, then on the phone tap **Scan computer code**.
4. **Explore.** Turn the phone sideways. Swipe up for the drawer and open **Hub**.

## What's inside

### From WinDock
* Secure QR pairing pinned to your PC's own certificate authority, PIN fallback, lockouts, DNS-rebinding protection
* Wi-Fi or USB tethering, automatic PC discovery, **Switch PC** between up to 8 computers
* App dock with pages, folders and website links; hold to rearrange
* Touchpad, PC keys, remote keyboard, PC clipboard history, signature pad
* Media controls with artwork, volume and brightness, power actions, screenshots and screen recording
* Files & Media transfer, glass themes and wallpapers, performance mode, idle dimming, update checks

### Pairy Hub (from Hubuddy and PhoneBox)
| Tab | What it does |
| --- | --- |
| **Board** | Drag-and-drop widget layout: pages, resize, 37 live widgets, templates (Desk, Developer, Monitor, Media, Home), saved on the PC |
| **Overview** | CPU (with per-core bars), memory, disks, network speed, uptime, battery, weather, AI status, live webhook values |
| **AI** | Claude Code and Codex sessions on the PC: project, model, last tool, tokens, working / waiting / idle |
| **Allow / Deny** | Claude Code permission prompts pop up on the phone wherever you are in the app. Unanswered in 2 minutes → the PC asks as usual |
| **Deck** | Tap-to-run macros: launch apps, open links, key combos (Ctrl, Shift, Alt, Win), type text, media and system controls, waits. Plus quick keys, and one-tap **preset packs** for Blender, DaVinci Resolve, Photoshop, VS Code and presentations |
| **Tara** | Voice and typed commands: "Hey Tara, volume 40", "open Spotify", "pause", "press ctrl shift t", "render image". Mic button on Android; optional always-listening "Hey Tara" mode while the tab is open |
| **Automation** | Token-protected webhooks show values and notifications on the phone; Home Assistant entity states and toggles; GitHub Actions status |
| **Tools** | Focus timer, internet radio, shared checklist and notes saved on the PC |
| **Idle screen** | After a few idle minutes the phone becomes a desk clock with weather, PC load and AI status |

### Board: build your own panel

Hub → **Board** → **Edit board**. Drag widgets by the ⠿ handle, resize with W± / H±, add from the catalog
(clocks, world clock, countdown, stopwatch, focus timer, CPU, cores, memory, disks, network, uptime, battery,
weather, forecast, AI status, AI sessions, approvals, macro buttons, key combos, app launchers, media keys,
now playing, volume, power, webhook values and feeds, activity, Home Assistant entities, GitHub CI, notes,
checklist, radio, labels), add pages, or start from a template.

<p align="center"><img src="docs/pairy/board.png" width="900" alt="Pairy Board with clock, date, PC summary and media widgets"></p>

<p align="center"><img src="docs/pairy/hub-tara.png" width="900" alt="Tara voice tab: say or type a command"></p>

<p align="center"><img src="docs/pairy/approval.png" width="440" alt="Claude Code permission prompt on the phone"> <img src="docs/pairy/hub-deck.png" width="440" alt="Control Deck macros and quick keys"></p>

### Answer Claude Code prompts from your phone

Add this to `~/.claude/settings.json` on the PC (Windows installer path shown):

```json
{ "hooks": { "PreToolUse": [ { "matcher": "Bash|Edit|Write|MultiEdit|NotebookEdit|WebFetch",
  "hooks": [ { "type": "command", "timeout": 120,
    "command": "\"%LOCALAPPDATA%\\Programs\\Pairy\\node.exe\" \"%LOCALAPPDATA%\\Programs\\Pairy\\src\\pairy-claude-hook.mjs\"" } ] } ] } }
```

On Linux or from source use `node /path/to/pairy/src/pairy-claude-hook.mjs`. Set `PAIRY_PORT` if Pairy runs on a port other than 8620.

### Send values to your phone

```sh
curl -X POST -H "x-pairy-token: <token from Hub → Automation>" -H "content-type: application/json" \
  -d '{"value":42,"text":"Build finished"}' http://<pc-address>:8620/api/hub/hook/build
```

## Build from source

```sh
npm ci && npm test          # 42 test oracles, including the Hub and voice commands
npm start                   # PC host on http://localhost:8620
cd android && ./gradlew assembleDebug   # phone app
```

GitHub Actions (`.github/workflows/pairy-release.yml`) builds `Pairy-android.apk` and `PairySetup.exe` on every
push to `main`, and publishes them as a release when a `v*` tag is pushed.

## Security

Every Hub route sits behind the same pairing and session checks as the dock. Only two routes work without a
paired phone: the Claude Code hook (loopback only, custom header, no browser origins) and webhooks (per-PC
secret token, rotatable). Macros accept only allowlisted step types; key combos are parsed against a fixed key
list and typed text is base64-encoded before it reaches PowerShell, so nothing free-form reaches a shell.

## License

MIT. See [LICENSE](LICENSE) and [NOTICE](NOTICE) for the projects Pairy builds on.
