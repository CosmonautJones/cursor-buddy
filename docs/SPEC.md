# Cursor Buddy: product spec (v0.2, "fully featured, dead simple")

Owner request: *"simplify this whole process to get it up and running. make it fully featured like HeyClicky."*

Cursor Buddy is a Clicky-style companion for Windows. You hold a hotkey and talk. Buddy sees your screens, answers out loud, and points and draws on screen. The brain is the user's **Codex CLI signed in with ChatGPT** (`codex app-server`). Speech in (Whisper) and speech out (Kokoro) run locally on the GPU. **There is no OpenAI API key path, ever.**

---

## 1. What Clicky / HeyClicky does (research, Nov 2026)

| Area | Clicky behaviour | Source |
|---|---|---|
| Interaction | Hold **Ctrl+Option** to talk. The hotkey is a listen-only event tap, so other apps still see the modifiers. On release it takes one screenshot per monitor and sends them with the transcript. | [isaac-flath article](https://isaac-flath.kit.com/posts/point-and-talk-how-clicky-s-ai-interface-works), [farzaa/clicky AGENTS.md](https://github.com/farzaa/clicky/blob/main/AGENTS.md) |
| States | idle → listening → processing → responding (`CompanionManager.swift`). A waveform shows while listening and a spinner while processing. | AGENTS.md |
| Companion | A blue triangle in a transparent, click-through overlay window on each screen. It flies along a bezier arc to `[POINT:x,y:label:screenN]` targets, rotates toward its heading, scales up mid-flight, and shows a label bubble. | README, article |
| Transient cursor | If "Show Clicky" is off, the buddy fades in during an interaction and fades out about 1 s after it ends. | AGENTS.md |
| Response bubble | A text bubble and waveform next to the cursor (`CompanionResponseOverlay.swift`). | AGENTS.md |
| Conversation memory | The last 10 exchanges go into each request. HeyClicky also keeps "basic text summaries so it has context across sessions". | article, [heyclicky.com](https://heyclicky.com) |
| Menu-bar panel | Status item, plus a floating non-activating panel that dismisses on an outside click. It holds companion status, push-to-talk instructions, a model picker, permissions UI, a feedback button and Quit. | AGENTS.md |
| Onboarding | The panel walks the user through four permissions: Microphone, Accessibility (hotkey), Screen Recording and Screen Content. | README |
| Voice | Streaming STT (AssemblyAI, falling back to OpenAI, then Apple Speech) and ElevenLabs TTS, both behind a Cloudflare Worker key proxy. | README |
| Style | Lowercase, warm and short, written to be heard. It ends with a suggested next step. | article |
| Product extras | Drawing on screen, "heyclicky agent" background tasks, dictation, account deletion, Windows 10/11 support, and Free/Pro/Max plans. | heyclicky.com, [voiceos compare](https://www.voiceos.com/compare/heyclicky-windows) |

## 2. Where we are versus Clicky

**Already at parity or better:** push-to-talk with waveform and spinner, multi-monitor capture, bezier pointing with a label, and richer drawing (circle, arrow, box, highlight, underline, sketch). Speech is local, free and private. Streaming is sentence-chunked and interruptible.

**Gaps:**
1. **No onboarding.** A first run gives no feedback beyond a tray tooltip. Codex sign-in failure only shows up in the tray menu and the log.
2. **No panel.** All settings live in a tray context menu. There is no voice preview, no speed control, no hotkey choice and no history view.
3. **No captions or response bubble.**
4. **Memory is short and in RAM only.** Only the last 4 exchanges are sent, and history is lost on restart.
5. **Fragile Codex link.** If `codex app-server` dies, the next turn reboots it lazily, but status stays stale, and nothing restarts it with backoff or tells the user.
6. **Errors are silent or vague.** The only hints are "mic or speech model not ready" and "Codex error, see tray > Open log". A blocked mic, being signed out and models still loading all look alike.
7. **No transient mode.** The buddy is always visible.
8. **Fixed hotkey:** Ctrl+Alt only.
9. **No launch at login.**
10. **Single-instance bug.** `app.quit()` runs on the second instance, but `whenReady` still boots in that process, and the first instance gets no `second-instance` handler.

**Setup friction:** the user must have Node 22, run `npm install`, install the Codex CLI globally, run `codex login`, and then `npm start` from a terminal. There is no packaged build. Selftest output is written under the app root, which is read-only once packaged. And the packaged `userData` path would change if `productName` were set.

## 3. Goals and non-goals

**Goals**
- G1. Going from a fresh clone to talking takes **one double-click** (`Start-Buddy.cmd`), or one `.exe` (`npm run dist`).
- G2. A first-run **onboarding** window with a live checklist (Codex, mic, models, first turn).
- G3. A **control panel** that replaces the tray-menu settings.
- G4. Optional **captions**, persistent **conversation memory**, a **transient buddy** mode, a choice of **hotkeys**, and **launch at login**.
- G5. **Robustness**: Codex auto-restarts with backoff, every failure mode gets a specific on-overlay hint, and only one instance runs.

**Non-goals (and why)**
- **OpenAI API key or any other paid API.** The owner's rule is ChatGPT sign-in only.
- **Clicking or typing for the user, and "agent" mode.** Codex runs with tools disabled on purpose, for safety and to keep a turn to a single round-trip. A real agent is a separate product decision.
- **Cloud STT/TTS and a key proxy worker.** Local Whisper and Kokoro already cover this for free.
- **macOS-style permission prompts.** Windows has no Accessibility or Screen Recording TCC. Only the microphone has an OS privacy toggle, so onboarding checks the mic and nothing else.
- **LLM-generated cross-session summaries.** Each one would cost an extra Codex call. Persisting the last exchanges to disk gives most of the benefit for free.
- **Dictation mode, accounts and plans, analytics, auto-update.** None is needed for a personal tool. Auto-update can come later through electron-builder.
- **TypeScript, bundlers and UI frameworks.** Plain CommonJS in main and plain HTML/JS in renderers, as the repo already does.

## 4. Features and acceptance criteria

### F1. Settings store and IPC (foundation)
- `src/settings.js` loads and saves `%APPDATA%\cursor-buddy\settings.json`, merges it over defaults, clamps bad values, and emits `change`.
- New keys: `hotkey` (`ctrl-alt` | `right-alt` | `ctrl-space`), `captions` (default true), `alwaysShow` (default true), `launchAtLogin` (default false), `onboardingDone` (default false).
- Existing keys: `model`, `fast`, `voice`, `speed`, `sttModel`.
- Changes apply live, with no restart.
- History is persisted to `history.json`: up to 50 exchanges are kept, and the last 10 are sent as context.
- AC: unit tests cover defaults, merging, clamping and round-trips. Settings survive a restart. "Forget conversation" empties `history.json`.

### F2. Push-to-talk hotkey choice
- `src/hotkey.js` is a pure state machine over uiohook keycodes.
- `ctrl-alt` keeps today's behaviour: begins when exactly Ctrl and Alt are held, cancels if another key is pressed, and ends on release.
- `right-alt` begins when Right Alt alone is held. AltGr layouts report Ctrl+RightAlt, so that combination is accepted too.
- `ctrl-space` begins when Ctrl and Space are held. Caveat: uiohook only listens, so the focused app also receives the space. The panel says so.
- Holds shorter than 250 ms are still ignored.
- AC: unit tests drive keydown and keyup sequences and assert begin, end and cancel for each combo.

### F3. Codex robustness
- `CodexBrain` errors carry a `code`: `NOT_INSTALLED`, `NOT_SIGNED_IN` or `EXITED`.
- A supervisor in main restarts on `EXITED` with backoff 1, 2, 4, 8, 16 then 30 s, and resets after a healthy minute.
- It does not auto-restart on `NOT_INSTALLED` or `NOT_SIGNED_IN`. Those wait for a recheck, triggered by onboarding, the panel or the login terminal closing.
- `status.codex` is one of `starting | ready | restarting | signed-out | not-installed | error`, and comes with a detail string.
- The log records the child PID.
- Optional: plan usage from `account/rateLimits/read` is shown in the panel, and the line is hidden if the call fails.
- AC: unit tests cover backoff and the error codes. In a live check, killing only the logged codex PID makes the log show a restart and a second `codex ready`.

### F4. Clear on-overlay hints
- Pressing the hotkey while not ready shows a specific hint in the overlay bubble instead of listening:
  - "sign in to Codex: tray > Setup"
  - "Codex isn't installed: tray > Setup"
  - "warming up ears 42%"
  - "starting Codex…" (cold start) and "reconnecting to Codex…" (restart after a crash)
- A blocked or missing mic shows "mic blocked: Windows Settings > Privacy > Microphone". `NotAllowedError` and `NotFoundError` are told apart.
- A turn failure shows a one-line reason.
- AC: a unit-tested `hintFor(status)` pure function, and the log shows the hint text on a timed launch with Codex signed out (`BUDDY_CODEX_EXE` set to a missing path simulates not-installed).

### F5. Captions
- When `captions` is on, a small rounded bubble near the buddy shows the live transcript ("you: …"). The answer text replaces it as each segment starts playing, and the text accumulates and wraps.
- The bubble is at most 340 px wide and 4 lines tall, keeping the latest lines. It fades out about 6 s after speech ends.
- It follows the buddy and stays on screen.
- AC: the preview harness renders `test-results/captions-preview.png`. Toggling captions off sends no caption events.

### F6. Transient buddy
- When `alwaysShow` is off, the buddy is hidden while idle. It fades in on hotkey press and fades out 1 s after the turn's speech and marks finish.
- AC: preview harness frames show it hidden and then visible, and a unit test covers the visibility function.

### F7. Control panel (Clicky's menu-bar panel)
- A small frameless window (about 380×600) opens on tray left-click, placed next to the tray icon. It hides on blur and is also reachable from the tray menu as "Settings…".
- Contents:
  - live status: Codex, ears, voice, plan usage
  - model dropdown, from `brain.models`
  - Fast tier toggle
  - voice dropdown (all Kokoro voices, with friendly names for six) and a speed slider from 0.8 to 1.4, plus a **Preview** button that speaks "Hi, I'm Buddy."
  - hotkey radio with the ctrl-space caveat
  - toggles for captions, always-show buddy and launch at login
  - Forget conversation
  - recent history: the last 20 exchanges, newest first
  - Open log, Run setup again, Quit
- The tray context menu shrinks to Settings…, Setup…, Open log and Quit.
- AC: `npx electron . --snapshot` writes `test-results/panel.png` with real status. Settings changed via IPC show up in `settings.json`. The log shows a voice preview synthesized.

### F8. Onboarding (first run)
- A welcome window (about 560×640) is shown when `onboardingDone` is false or Codex is `not-installed` or `signed-out`. It is also reachable from tray > Setup… and the panel. Each step has a live state (pending, working, done or problem):
  1. **Codex.** Shows installed and signed-in state. **Sign in with ChatGPT** opens a terminal running `codex login`. When that terminal exits, or on **Recheck**, the brain is restarted. If Codex is not installed, the step shows the `npm i -g @openai/codex` command with a Copy button and a **Install for me** button that runs it in a terminal.
  2. **Microphone.** The window requests the mic and draws a live level meter. The step completes when the level passes a threshold. If the mic is blocked, a button opens `ms-settings:privacy-microphone`.
  3. **Speech models.** Shows Whisper and Kokoro download progress bars and the device (WebGPU or CPU). A warning appears on CPU.
  4. **Try it.** "Hold <hotkey> and say hi." Completes on the first successful turn and shows what was heard.
- The footer button reads **Skip setup** until every step is done, then **Finish**. Either one sets `onboardingDone` (permanently; tray > Setup… reopens it) and closes the window. Closing with X does not set it, so the window comes back on the next launch.
- AC: `--snapshot` writes `test-results/onboarding.png`. A timed launch with a fresh `onboardingDone:false` logs `onboarding shown`. With `BUDDY_CODEX_EXE` set to a bogus path, the Codex step snapshot shows not-installed.

### F9. Single instance and launch at login
- The second instance quits before booting anything. The first instance gets a `second-instance` event and opens the panel.
- Launch at login uses `app.setLoginItemSettings`. In dev it passes the app path as an argument; packaged, it uses the exe itself.
- AC: launching twice leaves one electron process tree and logs `second instance -> panel`. `app.getLoginItemSettings().openAtLogin` matches the setting: every change logs `launch at login: <true|false>` read back from it.

### F10. Dead-simple setup and packaging
- `Start-Buddy.cmd` at the repo root does the following, in order:
  1. checks that Node 22+ is present, and if not prints the winget or nodejs.org instructions and pauses
  2. runs `npm install` if `node_modules` is missing or older than `package-lock.json`
  2b. downloads the Electron binary (`node node_modules\electron\install.js`) when `dist\electron.exe` is missing; Electron's npm package no longer fetches it on install
  3. checks for the Codex CLI and offers `npm i -g @openai/codex`
  4. checks `codex login status` contains "ChatGPT", and offers to run `codex login`
  5. launches `node_modules\electron\dist\electron.exe .` detached, with no console left behind
- `Start-Buddy.cmd --check` runs every check without prompting or launching and exits with 0 or 1.
- `npm run dist` runs electron-builder (devDependency) to build a Windows **portable** exe in `dist/`, with `uiohook-napi` unpacked from asar.
- When packaged, `userData` is pinned to `%APPDATA%\cursor-buddy`, and selftest output goes to `userData`.
- README setup collapses to "double-click Start-Buddy.cmd" or "run the exe".
- AC: `cmd /c Start-Buddy.cmd --check` exits 0 on this machine. `npm run dist` produces the exe. Running `dist\*.exe --selftest` writes `%APPDATA%\cursor-buddy\test-results\selftest.json` with a successful voice loop. A `--selftest` that can't get Codex, Whisper and Kokoro ready (or waits past 180 s) writes `{ok:false, reason}` and exits 1 instead of hanging.

## 5. Architecture changes

```
src/settings.js   NEW  load/save/normalize + EventEmitter; history store
src/hotkey.js     NEW  pure PTT state machine (combo -> begin/end/cancel)
src/status.js     NEW  status shape + hintFor(status) (pure, tested)
src/codex.js      typed errors, pid logging, rateLimits(); supervisor (restart/backoff)
src/main.js       wires the above; windows: overlay(s), engine, panel, onboarding;
                  ipcMain.handle: settings:get/set, status:get, history:get/clear,
                  codex:login, codex:install, codex:recheck, voice:preview, open-log, quit;
                  broadcasts 'status', 'settings', 'caption', 'first-turn' to all windows;
                  --snapshot flag; userData pin; single-instance fix
src/preload.js    + invoke(channel, data)
src/engine/*      voices list forwarded; 'preview' speak; mic error names
src/overlay/*     caption bubble, transient visibility, hint bubble already exists
src/panel/*       NEW  panel.html / panel.js / panel.css (shared look with onboarding)
src/onboarding/*  NEW  onboarding.html / onboarding.js
Start-Buddy.cmd   NEW
package.json      + "dist" script, electron-builder devDependency + build config
```

All renderers load through the existing `app://buddy/...` protocol with the shared preload. The look is a dark, compact panel in Segoe UI with the buddy blue (`#3b82f6`), with no CSS framework.

## 6. How agents verify (no keyboard, mic or eyes on the overlay)

| Check | Proves |
|---|---|
| `npm test` (`node --test`): prompt, settings, hotkey, status/hint, codex backoff and error tests | pure logic |
| `node --check` on every changed `.js` file | syntax |
| `npx electron . --selftest` → `test-results/selftest.json` | Kokoro→Whisper loop and one real Codex turn still work |
| `npx electron . --snapshot` → `test-results/panel.png`, `onboarding.png` (read the PNGs) | the windows render real status |
| `npx electron scripts/preview/main.js` → `marks-preview.png`, `captions-preview.png` | overlay drawing, captions, transient mode |
| `timeout 45 npx electron .`, then read `%APPDATA%\cursor-buddy\buddy.log` | boot, onboarding shown, supervisor, second instance |
| Kill the logged codex PID during a timed launch | auto-restart with backoff |
| `cmd /c Start-Buddy.cmd --check`; `npm run dist`; `dist\*.exe --selftest` | setup and packaging |

Keep real Codex calls to a handful: selftest plus one or two probes per task. Always finish with `Stop-Process -Name electron -Force`.
