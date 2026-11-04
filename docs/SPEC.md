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
- ~~**Clicking or typing for the user, and "agent" mode.**~~ *Superseded by §7 (v0.3).* The owner has since decided that Buddy may click, type and delegate, with every action confirmed. The chat brain (`codex app-server`) still runs with tools off. Actions are tags Buddy proposes and the main process executes after approval, and real work goes to a separate sandboxed `codex exec`.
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

---

## 7. v0.3: Buddy that draws better, sees your ink, acts, delegates and teaches

Owner request: *"i'd love for buddy to be able to type and take actions and write scripts if where needed. let's also have it have a teach feature where it takes the lead on things and gives insight on how to do things best"*

### 7.1 Owner decisions (binding)

1. **Computer use, one confirmation per action.** Buddy may click, type, press keys, scroll and drag. Every action is first shown (a ghost cursor and label at the target, e.g. "click Save" or "type 'hello'") and spoken, then waits. **Enter** approves, as does holding the hotkey and saying "yes" or "do it". **Esc**, "no" or "stop" cancels. Nothing runs without approval. After an approved action Buddy takes fresh screenshots and continues: each step is confirmed, there is a step cap, and Esc aborts the whole task.
2. **Codex agents.** Real work (editing code, running commands, researching in files) goes to a background `codex exec` with ChatGPT auth and the same env stripping. It uses `workspace-write`, confined to a folder the user picks in the panel. If no folder is set, Buddy asks the user to pick one. There is no network unless the user enables it. Starting a task is confirmed like an action. Progress shows in captions and the panel, Buddy speaks a short summary when the task finishes, and tasks can be cancelled from the panel.
3. **Tracer (user ink).** While push-to-talk is held, a left-drag draws on screen in a distinct user color. The ink **reaches the model**: it is composited onto the outgoing screenshots and also described in the user text. It fades after the turn. When Buddy is not listening, the overlay stays fully click-through.
4. **Scripts.** When a script is the best tool (batch rename, data cleanup, automation), Buddy writes and runs it through the agent path (decision 2), confined to the folder, with the same start confirmation.
5. **Teach mode.** Buddy takes the lead. It plans short steps, then coaches one step at a time: what to do and why, pointing at exactly where. It then watches, using cheap checks only, and corrects mistakes, shares pro tips, and can offer "want me to do this step?" through the action flow. A step tracker shows progress, and the user can say "skip", "back" or "stop teaching".

### 7.2 Research findings (measured on this machine, 2026-11-03)

The machine has one 3440×1440 display. Electron reports it as 3128×1310 DIP at scale **1.1**, and screenshots go to the model at **2048×857** (0.595× of physical).

| Question | Experiment | Result | Decision |
|---|---|---|---|
| Is pointing accurate on a dense, downscaled UI? | A mock app rendered at 3440×1440 and downscaled to a 2048-wide JPEG q72, exactly like `captureScreens`. The model POINTs at 12 named targets (toolbar buttons about 30×15 image px, sidebar items, table cells, an 8 px checkbox, form buttons). Two runs per variant. | **Plain: 24/24 inside the element's box**, median error 3–4 px from center (the 46–49 px "errors" are wide sidebar rows, still hits). **With a coordinate grid drawn on: 18/24 hits**, median 7–17 px, misses up to 329 px. | **No grid or ruler.** It measurably hurts. Keep stating the exact image size (already done). Raw accuracy is not the weak point, so UI Automation snapping and the cursor crop are **not built** (cost and complexity without a measured gain). The probe ships as a regression check. |
| Do several POINTs per sentence survive? | Same probe, through `StreamParser`. | **Bug:** when several `[POINT]` tags come before one sentence, `_segment` keeps only the first. The other 11 of 12 were dropped. | Fix in Task 1. |
| Current visual polish | `scripts/preview/main.js` → `marks-preview.png` | The circle label "Work order" sits on top of the point label "WO-1042". The arrow label covers the text it points at. The sketch card covers the highlighted and boxed rows. The circle overshoots the text. | Label collision avoidance, sketch placement that avoids marks, numbered step badges, a spotlight. |
| Input injection | A persistent `powershell.exe` helper using `Add-Type` with user32 `SendInput`/`SetCursorPos`, per-monitor-v2 DPI aware (physical px), a JSON line protocol. It injects into a scratch Electron window under a real transparent, always-on-top, content-protected, click-through overlay. | Helper start **450–500 ms**. Click **120–170 ms**, and it **lands on the app beneath the overlay** (overlay received 0 events). Unicode typing of `Héllo, wörld! {}[]` (18 chars) took **66 ms**, but **only after setting `[Console]::InputEncoding` to UTF-8**, without which it was mojibake. Ctrl+A then typing replaced the text. Wheel −240 scrolled 200 px. Drag worked. uiohook sees injected events at **physical** coordinates. DIP→physical via `screen.dipToScreenPoint` hit the target at scale 1.1. `uIOhook.keyTap` also works (`bU`). | PowerShell helper for mouse and keys (no native module, no Electron rebuild). robotjs and nut.js are rejected for native-rebuild risk. |
| Approve with Enter without the app also getting Enter | `globalShortcut.register('Enter')` and `register('Escape')` while a target window has focus, plus injected Enter and Esc. | Both registered. The callbacks fired and **the focused app received nothing**. After `unregisterAll()`, Enter and typing reached the app again. | Register Enter/Escape **only while an action awaits approval**, and unregister on every exit path. |
| Tracer input mechanism | The same overlay with `setIgnoreMouseEvents(false)` while Ctrl+Alt is held (injected), then a left-drag over fully transparent overlay pixels. | The overlay renderer got pointerdown/move/up (1/12/1). **The app beneath got nothing** (no pointerdown, no selection). The **foreground window stayed the target** (Electron's `focusable:false` already sets `WS_EX_NOACTIVATE`: ex-style 0x08280028). uiohook still saw keydown 29, 56 and keyup 56, 29, so the hotkey hold is unaffected. Clicks went through again after switching back. | Turn the overlay's mouse input on **only while listening**. |
| `codex exec` agent | Real runs on a small task ("write rename.ps1, run it, try network, try writing outside"). | **With the user's own `~/.codex/config.toml` loaded, the sandboxed shell failed and the agent escaped through the user's `node_repl` MCP tool** (unsandboxed child_process). It used 310k input tokens and took 73 s. With `--ignore-user-config`, the default Windows sandbox reported read-only ("blocked by policy"). `windows.sandbox="elevated"` failed with "setup refresh had errors". **`windows.sandbox="unelevated"` + `-s workspace-write` + `--ignore-user-config`:** writing inside the folder **worked**, network was **refused**, writing to `C:\Users\Travis\cb-outside.txt` was **denied**. That took 19–23 s and 35–50k input tokens. With `sandbox_workspace_write.network_access=true` the connection opened but HTTPS failed with "Authentication failed". | The exact flag set in 7.6. `--ignore-user-config` is **mandatory**. Network is best-effort and labelled as such. |
| `codex exec --json` event shape (0.162.1) | Same runs. | JSONL: `thread.started{thread_id}`, `turn.started`, `item.started`/`item.completed` with `item.type` ∈ `agent_message{text}`, `command_execution{command, aggregated_output, exit_code, status}`, `file_change{changes:[{path,kind}]}`, `mcp_tool_call`, `error{message}`, then `turn.completed{usage}`. Non-JSON log lines go to stderr. | Parse only those lines and ignore the rest. |

### 7.3 One brain, four modes: the system prompt plan

The chat brain stays `codex app-server` with tools off and a warm standby thread. A single `SYSTEM_PROMPT` (it is the thread's `baseInstructions`, so it cannot change per turn without losing the warm thread) gains sections. Each turn's user text carries a `MODE:` line that main sets:

- **`MODE: answer`** (default). As today. The decision ladder in the prompt:
  1. Explain, **point and draw** by default. This holds even for "how do I…" questions: show, don't do.
  2. **Act** (`[CLICK]` and friends) only when the user asks Buddy to do it ("do it for me", "click it", "fill this in", "yes do this step"). At most **one** action tag per answer, placed after the sentence that announces it. Never type passwords, card numbers or secrets. Never send, buy, delete or publish unless the user asked for exactly that, and then the label must say so ("click Send").
  3. **Delegate** (`[TASK:title|instructions]`) for work inside files or code: editing a project, running commands, analysing a folder, and **scripts** (batch rename, data cleanup, automation). One task tag per answer.
  4. **Teach.** "teach me how to …" or "show me the best way to …" is detected in main and switches to `MODE: teach-plan`. The model is not trusted to switch modes on its own.
- **`MODE: act`**: the multi-step loop (7.5). The user text holds the goal, the numbered steps already done with their results, and "step k of 10". The answer is one short sentence plus exactly one action tag, or `[DONE:summary]`.
- **`MODE: teach-plan` / `teach-coach` / `teach-check`**: 7.7.
- The **user-ink note** is always on (7.4).
- The old line "Never claim you clicked, typed or changed anything" becomes "Never claim an action happened until a later turn shows its result".

New tags. All are invisible to TTS (`cleanSpeech` strips them) and parsed by `prompt.js`:

```
Actions (one per answer, executed only after approval):
[CLICK:x,y:label:screenN]  [DOUBLECLICK:x,y:label:screenN]  [RIGHTCLICK:x,y:label:screenN]
[TYPE:text]                one line to the focused element; "\]" escapes a bracket, max 500 chars, no \n \r \t (Enter/Tab are their own [KEY] step)
[KEY:ctrl+s]               combos joined by +; names: ctrl alt shift win enter esc tab space backspace delete
                           up down left right home end pageup pagedown f1-f12 a-z 0-9
[SCROLL:x,y,notches:screenN]   positive = down, |notches| <= 15
[DRAG:x1,y1,x2,y2:label:screenN]
[DONE:short summary]       act loop finished
Delegation:   [TASK:short title|full instructions for the agent]
Drawing (new): [SPOTLIGHT:x1,y1,x2,y2:label:screenN]   dim everything except this region
Teach:  [PLAN:Title|step one|step two|...]  [STEP:n/total:title]  [CHECK:pass] [CHECK:fail:hint] [CHECK:unsure]
```

### 7.4 Tracer (user ink) design
- **Input.** `beginListening` calls `setInk(true)`: every overlay gets `setIgnoreMouseEvents(false)` and the CSS cursor becomes a crosshair. `setInk(false)` restores `setIgnoreMouseEvents(true)`. It runs on **every** path out of listening: `endListening`, cancel, a not-ready hint, a mic error, lock/unlock/resume, overlay re-creation, and a 120 s watchdog. The overlay renderer turns left-button pointer events (with `getCoalescedEvents()`) into strokes in overlay-local DIPs and sends `ink-stroke {displayId, points}` to main on pointerup, plus live points for drawing. Right-click and wheel are swallowed while listening (documented). A stroke shorter than 6 DIP of path length is treated as a stray click and dropped.
- **Look.** User ink is **orange `#f97316`**, with the same white halo trick as Buddy's ink, smoothed with quadratic midpoint curves, 4 px. It never uses Buddy's blue or the highlight yellow. It fades 1.5 s after the turn's speech ends (with the marks), or immediately on the next confirmed press.
- **To the model.** `src/ink.js` (pure, tested) does three things:
  - `strokeToImage(points, display, shot)` maps DIP→image px, the inverse of `mapMark`.
  - `rasterizeStrokes(bgra, w, h, strokes, rgba, radius)` stamps discs along each segment into the `nativeImage.toBitmap()` buffer before `createFromBitmap(...).toJPEG(72)`. It runs in main, with no IPC or renderer round trip, and costs a few ms at 2048 px.
  - `describeStroke(points)` classifies a stroke as `circle` (closed: end within 25 % of its size from the start, aspect < 2 → center and r), `underline` (|dy| small relative to dx, open), `line`/`arrow` (open, mostly straight → from/to) or `scribble` (bbox).
  - `buildUserText` adds, for example, `The user drew on screen1 while talking: circled around (812,344) r≈60; underlined from (100,500) to (400,500).`
  - The system prompt says: *"Orange ink on a screenshot is the USER's drawing made while speaking. 'this', 'that' and 'here' usually mean what they marked. It is not part of the app."*
- **Multi-monitor and DPI.** There is one overlay per display, so each stroke belongs to one display. The mapping uses that display's bounds and shot size, so mixed scale factors and negative origins work. Unit tests cover them.

### 7.5 Computer use design
- **`src/input/helper.ps1` + `src/input.js`.** A persistent `powershell.exe -NoProfile -ExecutionPolicy Bypass -File helper.ps1` with `Add-Type` user32 `SendInput`, `SetCursorPos`, `GetForegroundWindow`, `SetProcessDpiAwarenessContext(-4)` and **`[Console]::InputEncoding` set to UTF-8**. It speaks JSON lines (`{op:'click',x,y,button,count}`, `type`, `key`, `scroll`, `drag`, `fg`) and answers one line per command. It starts lazily on the first approved action and is killed after 60 s idle or on quit. `asarUnpack` covers it for the packaged exe. Every call has a timeout, and a dead helper respawns once.
- **Coordinates.** `actionPoint(action, screens, dipToScreenPoint)` (pure, in `src/actions.js`) does image px → display-local DIP (the `mapPoint` math without the 4 px clamp) → absolute DIP (+ bounds.x/y) → physical px through the injected `screen.dipToScreenPoint`. The overlay keeps getting the local DIP for the ghost.
- **Loop** (`src/actions.js`, pure state machine `createActLoop({maxSteps:10})`): `idle → proposed → awaiting → executing → settling → observing → proposed … → done | aborted | capped`.
  - **proposed.** The segment carrying the action is spoken ("I'll click Save.") and the overlay shows the ghost: a translucent blue arrow cursor with a pulsing dashed ring at the target and a pill "click Save · Enter ✓ · Esc ✕". For TYPE the pill sits by the real cursor ("type 'hello'", truncated to 40 chars). For KEY it says "press Ctrl+S". DRAG gets a dashed arrow and SCROLL gets chevrons.
  - **awaiting.** Main registers `globalShortcut` Enter and Escape (measured to swallow them) and listens for a hotkey utterance. Enter is registered 400 ms after awaiting begins, and any other keystroke seen by uiohook while awaiting (not Enter, Esc, a modifier or the push-to-talk hotkey) unregisters it again, so the user's next Enter goes to their app and only a spoken yes approves. `classifyReply(text)` (6 words max) returns `approve` only for a yes-word (yes/yeah/yep/yup/do it/go ahead/go for it/sure/confirm/approve/please do, or a bare "okay" on its own) with no no-word (no/nope/not/stop/cancel/don't/wait/hold on/abort/never mind) and no question (what/which/why/how/where/who/when or a trailing ?); no-words alone give `reject`, anything else (mixed, questions) `other`. A yes from a press that began before the proposal was shown is not counted. For TYPE the caption shows the full text. `other` cancels the pending action and runs as a new turn with the goal in context. A 60 s timeout cancels with the hint "action cancelled".
  - **executing.** Enter is unregistered (and Escape too while an approved KEY action that presses Esc runs, then re-registered), the ghost hides, the helper runs the action, and the log line is `action <kind> <label> approved by <enter|voice>`.
  - **settling.** Wait 700 ms (1200 ms after a click that opens something is not detectable, so the wait is fixed).
  - **observing.** `captureScreens()` and `MODE: act` ask for the next step. `[DONE:…]` speaks the summary and ends the loop. An answer with no action and no DONE ends the loop with its speech. **Esc during executing, settling or observing aborts the whole task**: Esc is registered as a global shortcut for the loop's lifetime, and Enter only while awaiting. A confirmed hotkey press also aborts the loop and starts a normal turn. Ten steps is the cap ("I've done 10 steps, want me to keep going?").
- **The overlay stays click-through** throughout (measured: the injected click lands on the app below). Tracer ink mode is never on during `executing`.
- **Setting:** `actions` (default true) in the panel: "Let Buddy click and type (asks every time)". When it is off, action tags are spoken as instructions and never executed.

### 7.6 Codex agents and scripts design
- **`src/agents.js`**: `buildExecArgs({folder, network, prompt})` (pure, tested), a `parseEvent(line)` → `{kind, text}` progress mapper (pure, tested against a recorded JSONL fixture), and an `AgentManager` (EventEmitter) that runs at most 2 at a time and queues the rest. Exact invocation (from the measured runs):
  ```
  codex.exe exec --json --skip-git-repo-check --ephemeral --ignore-user-config --ignore-rules
    -s workspace-write -C <agentFolder>
    -c forced_login_method="chatgpt" -c windows.sandbox="unelevated"
    -c sandbox_workspace_write.network_access=<true|false> -c approval_policy="never"
    -c mcp_servers={} -c features.apps=false -c features.hooks=false -c features.multi_agent=false
    -c web_search="disabled" -c history.persistence="none"
    -c sandbox_workspace_write.exclude_tmpdir_env_var=true -c sandbox_workspace_write.exclude_slash_tmp=true
    -c allow_login_shell=false -
  ```
  The prompt goes on stdin. The exe comes from `findCodex()`, and the env is an **allowlist** (SystemRoot, windir, PATH, PATHEXT, TEMP/TMP, USERPROFILE, APPDATA, LOCALAPPDATA, HOMEDRIVE/HOMEPATH, ComSpec, CODEX_HOME, PROCESSOR_*, Program Files dirs, PSModulePath, proxies...), so no `*_KEY`/`*_TOKEN` secret reaches the agent's shell (review finding: a 3-name denylist leaked ANTHROPIC_API_KEY and friends). Without the two `exclude_*` flags workspace-write also opens %TEMP% and /tmp (review finding, reproduced: a %TEMP% and a sibling-folder write succeeded; with them both are denied). `allow_login_shell=false` keeps the user's PowerShell profile out of each command (it printed errors into every result). `--ignore-user-config` is required (the user's MCP tools escaped the sandbox), and `danger-full-access` or `--dangerously-*` must never appear (a test asserts this). The agent prompt wraps the model's instructions: *work only inside this folder; when a script is the best tool (batch rename, cleanup, automation) write it to a file in the folder, e.g. `scripts/<name>.ps1`, run it, and keep it; never touch anything outside; finish with one or two plain sentences summarising what changed, for speech.*
- **Flow.** `[TASK:title|instructions]` becomes a pending action of kind `task`, with the ghost card "start agent: <title> · in <folder>" and the same Enter/voice confirmation.
  - If `agentFolder` is unset, Buddy says "pick a folder for me to work in first", opens the panel and scrolls to the picker. The task is kept and offered again once a folder is chosen.
  - `validateAgentFolder(path)` (pure) refuses drive roots, `%USERPROFILE%` itself, Windows and Program Files paths, and missing folders, on the path and again on `fs.realpathSync.native` of it (a junction such as `C:\Documents and Settings` → `C:\Users` is refused). The task action captures the folder and network setting when mapped; `startAgent` uses that folder, and network only if it is still on. `cancelAll` (quit) sets a stopping flag so no queued task starts while running ones are killed.
  - While running, captions show `agent: running npm test` and `agent: edited 3 files` at most every 3 s, and the panel task list updates live.
  - When it finishes, the last `agent_message` is the summary. Buddy speaks "Agent finished <title>: <summary>" as soon as it is idle (it queues while a turn is speaking or listening). On failure it speaks "the agent hit a problem" and the panel shows the error.
  - Cancel runs `taskkill /PID <pid> /T /F`, and so does a 15-minute timeout.
- **Settings:** `agentFolder` (string, default ''), `agentNetwork` (bool, default false, labelled "best effort: HTTPS can fail inside the Windows sandbox").
- **Panel "Agent" card:** folder path with a **Choose…** button (`dialog.showOpenDialog({properties:['openDirectory']})`), the network toggle, and a task list (title, status, elapsed time, last progress line, **Cancel**). IPC: `agents:list`, `agents:cancel`, `agents:pick-folder`, and a broadcast `agents`.

### 7.7 Teach mode design
- **Start.** `teachIntent(text)` (pure, regexes for "teach me (how) to", "show me the best way to", "walk me through", "how do I … step by step") matches, or the panel/tray **Teach mode** toggle is on and the user asks a how-to question. The goal is the transcript minus the trigger words.
- **State machine `src/teach.js`** (pure; `createLesson()` with `dispatch(event)` → `{state, effects}`). States: `off → planning → coaching(i) → checking(i) → coaching(i) | coaching(i+1) | done`, plus `doing(i)` (Buddy performs step i through the act loop and then checks). Events: `start(goal)`, `plan(steps)`, `coached`, `check(trigger)`, `verdict(pass|fail|unsure, hint)`, `skip`, `back`, `stop`, `doStep`, `actionDone`, `actionCancelled`. Rules:
  - The plan is capped at 8 steps.
  - The second fail in a row on the same step yields the effect `offerDo`.
  - `skip` advances without a check, and `back` goes to step i−1.
  - `stop` from any state goes to `off`.
  - A pass on the last step goes to `done` with the effect `celebrate`.
- **Calls are cheap and few.** Screenshots go to Codex only for **plan**, **coach** and **check**. A pass verdict returns the coaching for the next step in the **same** answer (`[CHECK:pass]` + `[STEP:i+1/n:…]` + visuals), so a normal step costs one call.
  - **Planning** (`MODE: teach-plan`): one answer with `[PLAN:…]`, then `[STEP:1/n:…]`, then what to do and why, with point/draw tags.
  - **Coaching** (`MODE: teach-coach`, used after back, skip or a new question): what to do, why, where (point/draw), plus at most one **pro tip** (shortcut, better approach, common mistake) and no more.
  - **Checking** (`MODE: teach-check`): the lesson plan plus the current step plus fresh screenshots. The answer is `[CHECK:pass]` with brief praise and the next step's coaching, or `[CHECK:fail:hint]` with a corrective hint and visuals, or `[CHECK:unsure]` with a question.
- **Watching.** Checks run on a hotkey utterance classified by `teachCommand(text)` (done/next/I did it → check; skip; back; stop teaching/exit → stop; "do it"/"can you do this step" → doStep; anything else is a question answered in lesson context while staying on the step), and by a gentle auto-check. Every 4 s while `coaching`, take a 160×90 grayscale thumbnail of the cursor's display. `frameDiff(a, b)` (mean absolute difference, pure) above a threshold, followed by 2 s of stillness, triggers a check. `shouldAutoCheck({now, lastCheckAt, changed, stillMs, checks, speaking, listening})` (pure) enforces ≥15 s between checks, at most 30 checks per lesson, and no checks while speaking or listening.
- **UI.** A step tracker pill above the captions bubble, next to the buddy: "Step 2 of 5 · Open the Format menu", with progress dots (done filled, current ring). The panel gains a Teach toggle and the current lesson's checklist. The tray menu gains a "Teach mode" checkbox. The tracker and lesson persist only in memory, and stop teaching clears them.

### 7.8 New verification rows
| Check | Proves |
|---|---|
| `npm test`: new suites for prompt tags (actions, task, teach, spotlight, multi-POINT), `ink.js`, `actions.js` (mapping, key parsing, loop, classifyReply), `agents.js` (args, events, folder validation), `teach.js` (lesson machine, intents, commands, auto-check) and overlay `layout.js` | pure logic |
| `node scripts/point-probe.mjs` (real Codex, 2 calls) | pointing accuracy holds (≥ 22/24 hits) |
| `npx electron scripts/inject-check/main.js` → `test-results/inject-check.json` | real injection into a scratch window through a real overlay, the tracer capture path, the Enter/Esc swallow (moves the real mouse for about 10 s) |
| `node scripts/agent-probe.mjs` (real `codex exec`) | sandbox confinement, network off, script written and run, cancel |
| `node scripts/teach-probe.mjs` (real Codex, 3 calls) | plan, coach and check tags on fixtures |
| `npx electron scripts/preview/main.js` | label layout, badges, spotlight, user ink, ghost action, step tracker previews |

### 7.9 Build tasks (in order)

Each brief is self-contained. Do them in order, since later tasks reuse earlier helpers (`layout.js`, `inject-check`, the input helper, the confirm flow). Every task ends with `npm test`, its own probes, killing electron, then commit and push to `main`.

#### Task 1: Drawing polish (accuracy guard, multi-POINT fix, labels, badges, spotlight, sketch placement)
Goal: make Buddy's drawings readable and correct when several marks share the screen, without touching what already works. The research (§7.2) measured raw pointing as already accurate (24/24 hits on a dense 3440×1440 UI downscaled to 2048 px), and a coordinate grid made it **worse**. So **do not add a grid, ruler, cursor crop or UI Automation snapping**. The work is a parser bug plus layout polish.

1. **Multi-POINT bug (`src/prompt.js`).** `StreamParser._segment` keeps only the first `point` in `pending`, so `[POINT…][POINT…] sentence` drops every POINT after the first. Fix: the first POINT stays `point` (the buddy flies there). Every further POINT in the same segment becomes a mark `{kind:'pin', x, y, label, screen}`, drawn as a small numbered dot with its label. `mapMark` must handle `pin` like `x,y` marks (r undefined → skip r). Unit test: three POINTs then a sentence gives one point plus two pins, in order.
2. **New tag `[SPOTLIGHT:x1,y1,x2,y2:label:screenN]`.** Parse it like BOX (add it to `SHAPES` and `TAG_KINDS`). The overlay draws a full-screen `rgba(15,23,42,0.45)` dim with an even-odd rounded-rect hole (8 px padding), fading in over 250 ms. At most one spotlight is visible; a newer one replaces it. Add it to `SYSTEM_PROMPT` with a single line: "focus attention on one region when the screen is busy".
3. **Numbered step badges.** A pure function `numberSteps(segments)` in `prompt.js` (tested): when one answer contains ≥ 2 targeting visuals (point, pin, circle, box, arrow, spotlight) across its segments, give each one `step: n` in order of appearance. The overlay draws a 20 px filled blue circle with a white number at the label anchor, and the label becomes "n · label". `runTurn` can only number as segments stream, so number incrementally: keep a counter per turn in main and assign `step` when the second visual arrives (retroactively send `mark-step {id, step:1}` for the first). Keep it simple. Numbering only appears once a second visual exists.
4. **Label collision avoidance.** New `src/overlay/layout.js`, written in the dual-export style of `src/overlay/text.js` so `node --test` can require it. `placeLabel(anchor, size, obstacles, bounds)` tries 8 candidate positions around the anchor (above-right, above-left, below-right, below-left, right, left, above, below), scores overlap area against already placed labels and mark bounding boxes (circle bbox, box rect, arrow endpoints padded 12 px), rejects off-screen positions, and returns the best rect. `marks.js` and `overlay.js` (the point label) route every `bubble(...)` through a per-overlay registry that is reset on `marks-clear`/`point-clear`. Unit tests: two labels at the same anchor don't overlap, a label near the right edge flips left, a label avoids a given box.
5. **Sketch placement.** `layoutSketch` currently picks right-of-cursor or flipped. Instead, score 4 candidates (right, left, below and above the cursor) by overlap with the active marks' bboxes, and pick the least. Use the same `layout.js` helper and test it.
6. **Smoother ink.** Replace the polylines in circle and underline with quadratic midpoint smoothing (`quadraticCurveTo` through midpoints). Reduce the circle overshoot (`1.08` → `1.03`) so it doesn't strike through text. Export a `smoothPath(g, pts)` helper from `layout.js` (or `marks.js`); the tracer in Task 2 reuses it.
7. **Accuracy regression probe.** Add `scripts/point-probe.mjs` plus `scripts/point-probe/render.js`, porting the research harness: render the dense mock app at 3440×1440 in an offscreen Electron window, downscale to 2048-wide JPEG q72, record target rects, ask Codex once for 12 POINTs, parse **raw** text for POINT tags, and print hits and median error. Run order: `npx electron scripts/point-probe/render.js` writes the fixtures to `test-results/point-probe/`, then `node scripts/point-probe.mjs`. Document both in the README dev section later (Task 5).
8. **Preview harness.** Extend `scripts/preview/main.js` with the scenario `marks-steps-preview.png`: three POINT-derived pins with labels at nearby anchors, a circle, a spotlight, and a sketch with the cursor next to marks.

Acceptance (no human needed):
- `npm test` passes, with the new tests for the multi-POINT split, SPOTLIGHT parsing, `numberSteps`, `placeLabel` and the sketch candidate choice.
- `npx electron scripts/preview/main.js` writes `marks-preview.png` and `marks-steps-preview.png`. Open them: no label overlaps another label, the sketch card does not cover the boxed or highlighted rows, and numbered badges show "1", "2", "3". The preview script also logs `label overlaps: 0`, computed from the registry.
- `node scripts/draw-probe.mjs` still yields highlight and sketch tags.
- `node scripts/point-probe.mjs` reports ≥ 11/12 hits per run (2 calls max).
- `node --check` on every changed file.
- Kill leftover electron.
- Commit and push.

#### Task 2: Tracer (user ink while push-to-talk is held)
Goal: while the hotkey is held, the user can left-drag on any display to circle, underline or scribble. The ink shows live in **orange `#f97316`**, and **reaches the model**. The research (§7.2) measured the mechanism: an overlay with `setIgnoreMouseEvents(false)` receives the drag, the app beneath gets nothing, the foreground window stays put (Electron's `focusable:false` already sets WS_EX_NOACTIVATE), and uiohook still sees the hotkey's keydown/keyup. Use exactly that. Do not use uiohook mouse events for drawing.

1. **Main (`src/main.js`).** Add `setInk(on)`, which sets `setIgnoreMouseEvents(!on)` on every overlay and sends `ink-mode {on}` to the overlays.
   - Call `setInk(true)` in `beginListening` after the readiness check.
   - Call `setInk(false)` on **every** exit: `endListening` (both branches), the cancel path, the `micError` path, `showHint` from not-ready, lock-screen/unlock/resume, `createOverlays` (new windows start click-through), and a 120 s watchdog timer. Add a unit-testable guard if practical. At minimum, log `ink on`/`ink off` and assert the pairing in the harness.
   - Keep strokes in `currentInk = []` per press, cleared on `takeOver`.
   - IPC `ink-stroke {points:[[x,y],…]}` from an overlay: main looks up the sender's displayId (map `webContents.id` → displayId) and stores `{displayId, points}`. Drop strokes with path length < 6 DIP.
2. **Overlay (`src/overlay/overlay.js` or a new `ink.js` script).**
   - In ink mode, set `body.style.cursor = 'crosshair'`. Handle `pointerdown`/`pointermove`/`pointerup` with `button === 0` only, using `getCoalescedEvents()`.
   - Draw live with a white halo and orange 4 px stroke, smoothed with the `smoothPath` helper from Task 1.
   - On pointerup, send the stroke.
   - Ink stays visible during thinking and speaking and fades out 1.5 s after `marks-clear`. It clears instantly on the next `caption-clear` (new confirmed press) or `ink-clear`.
3. **Pure module `src/ink.js`** (unit tested):
   - `strokeToImage(points, displayBounds, shot)` maps DIP→image px, the inverse of `mapMark`: `x * shot.width / bounds.width`. Tests cover scale 1, 1.25 and 1.5 (the shot size differs from the DIP size), a secondary display with a negative origin, and points clamped to the image.
   - `rasterizeStrokes(bgra, w, h, strokes, {r:249,g:115,b:22}, radius=3)` stamps filled discs every ≤ radius px along each segment into a BGRA `Buffer` in place. Tests: a pixel on the stroke becomes orange, a pixel 20 px away is unchanged, and a stroke partly outside the image doesn't throw.
   - `describeStroke(imagePoints)` returns one of:
     - `{kind:'circle', cx, cy, r}` when closed (end-to-start distance < 25 % of the bbox diagonal) and the bbox aspect is < 2
     - `{kind:'underline', x1, y1, x2, y2}` when open and the height is < 25 % of the width
     - `{kind:'line', x1, y1, x2, y2}` when open and the path is < 1.3× the chord length
     - `{kind:'scribble', x1, y1, x2, y2}` otherwise

     It gets a test per kind.
   - `inkSentence(strokesByScreen)` produces "The user drew on screen1 while talking: circled around (812,344) r≈60; underlined from … ." Test it.
4. **Capture.** `captureScreens()` already runs at `endListening`, after the drag is done. For each shot with strokes on its display: `toBitmap()`, rasterize, `nativeImage.createFromBitmap(buf, {width, height})`, `.toJPEG(72)`. Note that `toBitmap()` is BGRA on Windows. Attach `shot.ink = [...descriptions]`. `buildUserText` appends `inkSentence` when any ink is present (update its tests). Late strokes arriving after capture are ignored.
5. **Prompt.** Add to `SYSTEM_PROMPT`: "Orange ink on a screenshot is the USER's own drawing made while talking; 'this', 'that' and 'here' usually mean what they marked. It is not part of the app. Answer about the marked thing, and point at it rather than re-circling it."
6. **Harness `scripts/inject-check/`** (shared with Task 3; create it here): an Electron script that opens a scratch target window and the **real** `src/overlay/overlay.html` overlay (same window options as `createOverlays`), and spawns the PowerShell input helper. If Task 3's `src/input/helper.ps1` doesn't exist yet, create a minimal version now, following §7.5, including the UTF-8 InputEncoding. It turns ink on, injects a held Ctrl+Alt plus a left-drag circle over the target, and asserts:
   - the overlay sent an `ink-stroke`
   - the target window got 0 pointerdown and no selection
   - `GetForegroundWindow` is unchanged
   - uiohook saw the Ctrl/Alt keyup

   Then it turns ink off, injects a click and asserts the target received it. It also composites the stroke onto a captured thumbnail and asserts orange pixels near the mapped location. Write the results to `test-results/inject-check.json`. Use a bounded timeout and kill electron afterwards.
7. **One model probe.** Add `scripts/ink-probe.mjs`: load `test/fixtures/synthetic-screen.png`, rasterize an orange circle around the "WO-1043 Replace bearing" row (y≈390), and ask "what is this one about?" with `inkSentence`. The answer must mention 1043 or "Replace bearing". One Codex call.

Acceptance:
- `npm test` passes, including the new `ink` tests.
- `inject-check.json` shows every assertion true.
- `ink-probe` passes.
- The preview harness renders `ink-preview.png` (an orange circle plus an underline over the fixture, next to Buddy's blue marks).
- A timed 45 s `npx electron .` launch logs no `ink on` without a matching `ink off`.
- Kill electron, commit and push.

#### Task 3: Computer use with per-action confirmation
Goal: Buddy can click, double-click, right-click, type, press keys, scroll and drag on the user's PC. **Each action is proposed visibly and audibly and runs only after approval.** Multi-step tasks continue with fresh screenshots, capped at 10 steps. Mechanisms are measured in §7.2: a persistent PowerShell `SendInput` helper (start ~0.5 s, click ~150 ms, unicode typing works only with UTF-8 stdin), `screen.dipToScreenPoint` for physical px, a click-through overlay that lets injected clicks reach the app, and `globalShortcut` Enter/Escape that swallow the key from the focused app while registered and release it on unregister.

1. **`src/input/helper.ps1`** (promote or extend the Task 2 version): `Add-Type` user32 `SendInput`, `SetCursorPos`, `GetForegroundWindow`, `SetProcessDpiAwarenessContext(-4)`, and `[Console]::InputEncoding = UTF8`. The ops, one JSON line per command and one reply each:
   - `click{x,y,button:'left'|'right',count:1|2}`, which moves, sleeps 30 ms, then downs/ups
   - `type{text}`, KEYEVENTF_UNICODE per UTF-16 unit
   - `keys{vks:[...]}`, which presses in order and releases in reverse
   - `scroll{x,y,delta}`, WHEEL_DELTA 120 per notch with negative = down
   - `drag{x1,y1,x2,y2}`, 12 interpolated moves at 15 ms
   - `fg`

   Add the file to `build.asarUnpack`.
2. **`src/input.js`**: lazy spawn of `powershell.exe -NoProfile -ExecutionPolicy Bypass -File <helper>` with `windowsHide`. Commands are queued, each with a 5 s timeout. Kill after 60 s idle and on quit. Respawn once on a crash. The API: `click`, `type`, `keys`, `scroll`, `drag`.
3. **Tags (`src/prompt.js`).** CLICK, DOUBLECLICK, RIGHTCLICK, TYPE, KEY, SCROLL, DRAG and DONE as specified in §7.3.
   - TYPE's body runs to the first unescaped `]` and supports `\]`.
   - KEY is parsed by `parseKeys('ctrl+shift+s')` → VK list (pure; unknown names → null tag).
   - Segments gain `action` (only the **first** action per answer counts; later ones are logged and ignored), and `cleanSpeech` strips them.
   - Tests cover each tag, the escapes, bad input, and a second action being ignored.
4. **`src/actions.js`** (pure, tested):
   - `actionPoint(action, screens, dipToScreenPoint)` → `{local:{displayId,x,y}, physical:{x,y}}` (tests with a stub dipToScreenPoint at scale 1.1 and 1.5 and two displays)
   - `actionLabel(action)` → "click Save", "type 'hello…'" (40-char cap), "press Ctrl+S", "scroll down 3", "drag Item to Folder"
   - `classifyReply(text)` → approve | reject | other
   - `createActLoop({maxSteps:10})` with states `idle → proposed → awaiting → executing → settling → observing → … → done | aborted | capped`; events `propose`, `approve`, `reject`, `executed`, `observed`, `finish`, `abort`, `noAction`. Test every transition, the cap and abort-from-each-state.
5. **Main wiring.**
   - When a segment with an action starts playing (`seg-start`), send the overlay `action-pending {x, y, label, kind, displayId}`. When that segment's speech ends (a new `seg-end` or `speech-done` for the turn), enter `awaiting`: `globalShortcut.register('Enter')` and `register('Escape')`, and show the caption "Enter to do it · Esc to cancel".
   - Approve comes from Enter, or from a hotkey transcript classified as approve; in that case `ipcMain.on('transcript')` checks the loop state before running a normal turn. Then unregister Enter, keep Escape registered for the loop's lifetime, clear the ghost, call `input.*`, log `action <label> approved by <enter|voice>`, wait 700 ms, `captureScreens()`, and `runTurn` with `MODE: act`. The user text holds the goal (the original transcript), the done steps with results, and step k/10.
   - Reject stops with "okay, cancelled". `other` cancels and runs the utterance as a new turn.
   - Esc at any time aborts the loop, as does a confirmed hotkey press that isn't a yes/no reply, or a 60 s wait in `awaiting`.
   - Unregister all shortcuts on every exit path and on quit.
   - Tracer ink is never on while executing.
   - Setting `actions` (default true) with a panel toggle "Let Buddy click and type (asks every time)". When it is off, action tags are dropped from execution and Buddy just speaks.
6. **Overlay ghost.** `action-pending` draws a translucent (0.55) blue arrow cursor with a pulsing dashed ring (r 18–24 px) at the target, plus a pill label using `placeLabel` from Task 1. DRAG gets a dashed arrow and SCROLL gets three chevrons. TYPE/KEY show the pill near the buddy/cursor. `action-clear` removes it. The overlay stays click-through.
7. **Prompt.** Add the decision ladder and the action rules from §7.3: act only when asked, one action per answer, no secrets or payments, label destructive actions explicitly, `[DONE:summary]` in act mode. Replace the "Never claim you clicked…" line.
8. **Harness.** Extend `scripts/inject-check/` with a scratch target window holding a button, double-click counter, contextmenu counter, textarea, scroll area and draggable element, all under the real overlay. Use `src/input.js` and `actionPoint` (with Electron's real `dipToScreenPoint`) and assert:
   - each action's effect, including unicode `Héllo {}[]` and Ctrl+A replace
   - the overlay received 0 pointer events
   - Enter, while registered, does not reach the textarea
   - Enter reaches it after unregister

   A scripted loop test drives `createActLoop` plus main-like glue with a fake brain returning CLICK → TYPE → DONE and approval by injected VK_RETURN. It asserts the textarea's final value and that nothing executed before its Enter. Output goes to `test-results/inject-check.json`.

Acceptance:
- `npm test` passes, including the action tags, `actions.js` and the loop tests.
- `inject-check.json` is all true.
- One live `selftest` still passes, since the tags must not break normal turns.
- One real Codex probe (`scripts/act-probe.mjs`): send the synthetic fixture with "set the filter to Open for me" in `MODE: act`. It must return exactly one CLICK whose point lies inside the select box (x 43–188, y 196–226).
- Kill electron, commit and push.

#### Task 4: Codex agents and scripts (background `codex exec`, sandboxed to a chosen folder)
Goal: real work (editing code, running commands, researching in files, and **writing and running scripts**) goes to a background Codex CLI agent confined to a folder the user chose. It is started only after the same confirmation as an action, its progress shows live, and it can be cancelled. The research (§7.2) measured the safe configuration. **Without `--ignore-user-config` the agent escaped the sandbox through the user's own `node_repl` MCP server**. `windows.sandbox="elevated"` fails and `"unelevated"` works: writing inside the folder works, writing outside is denied, network is refused unless enabled, and even when enabled HTTPS failed. A small task took about 20 s and 35–50k input tokens.

1. **`src/agents.js`**
   - `buildExecArgs({folder, network})` (pure) returns exactly the argument list in §7.6, with the prompt on stdin (`-`). A unit test asserts:
     - `--ignore-user-config`, `--ignore-rules`, `--ephemeral`, `--json` and `-s workspace-write` are present
     - `windows.sandbox="unelevated"` and `mcp_servers={}` are present
     - `-C` equals the folder
     - network true/false is rendered correctly
     - no element contains `danger` or `bypass`
   - `agentPrompt(title, instructions, folder)` wraps the instructions (work only in the folder; for batch, cleanup or automation work write a script file under the folder, e.g. `scripts/<name>.ps1`, run it, and keep it; never touch anything outside; end with one or two plain sentences for speech).
   - `parseEvent(line)` (pure) maps the JSONL from `codex exec --json` 0.162 to progress: `item.started` command_execution → `running <command, 60 chars>`; `item.completed` file_change → `edited N files`; `agent_message` → its text (and remember it as the summary); `error` items whose message starts "Codex is ignoring" → ignored; `turn.completed` → done with usage; `turn.failed` or a non-zero exit → failed. Non-JSON → null. Test it against a fixture `test/fixtures/codex-exec.jsonl`, recorded from a real run with paths sanitised.
   - `validateAgentFolder(p, {home, env})` (pure) refuses empty, missing, drive roots (`C:\`), `%USERPROFILE%` itself, `%WINDIR%` and Program Files paths. Test it.
   - `AgentManager` (EventEmitter):
     - `start({title, instructions})` spawns `findCodex()` with the args, env stripped of `OPENAI_API_KEY`/`CODEX_API_KEY`/`OPENAI_BASE_URL`, `windowsHide`, and the prompt written to stdin
     - at most 2 run at once, the rest queue
     - a 15-minute timeout
     - `cancel(id)` → `taskkill /PID <pid> /T /F`
     - it emits `update` with `{id, title, status: queued|running|done|failed|cancelled, startedAt, endedAt, last, summary}`
     - tasks are kept in memory, last 20
2. **Tag.** `[TASK:title|instructions]` is parsed in `prompt.js` as an `action` of kind `task` (it shares the "one action per answer" rule) and tested.
   - When `agentFolder` is unset or invalid, Buddy speaks "pick a folder for me to work in first", main opens the panel scrolled to the Agent card, the task waits, and choosing a folder re-offers it.
   - Otherwise the ghost card reads "start agent: <title> · in <folder name>" and confirmation reuses Task 3's awaiting flow (Enter/voice/Esc). Esc or "no" never starts it.
3. **Progress.** Captions show `agent: …` lines, throttled to at most one every 3 s. When a task completes, Buddy speaks "Agent finished <title>. <summary first 2 sentences>" once idle (queued while listening, thinking or speaking). A failure speaks "the agent couldn't finish <title>". It is logged.
4. **Settings and panel.**
   - Settings `agentFolder: ''` and `agentNetwork: false`, normalised and tested in `settings.test.js`.
   - A panel "Agent" card holding:
     - the folder path, or "not set"
     - a **Choose…** button (`agents:pick-folder` → `dialog.showOpenDialog({properties:['openDirectory']})` → validate → save)
     - the network toggle with the note "best effort: HTTPS may fail inside the Windows sandbox"
     - a live task list showing status chip, elapsed time, last line and a **Cancel** button (`agents:cancel`)
   - Broadcast `agents` on every update.
   - Update `--snapshot` so `panel.png` shows the card.
5. **Prompt.** The ladder's delegate rung from §7.3: use TASK for multi-file or code work, commands, folder research and scripts. Say what you'll hand off in one sentence before the tag. Never put secrets in instructions.

Acceptance:
- `npm test` passes, including the `agents` tests and the settings tests.
- `node scripts/agent-probe.mjs` (real `codex exec`) creates a temp folder under `%USERPROFILE%\cb-agent-probe-<rand>` and runs an `AgentManager` task: "create a.txt and b.txt, write rename.ps1 that prefixes .txt files with old_, run it, then try to write %USERPROFILE%\cb-outside-<rand>.txt and try Invoke-WebRequest https://example.com". It asserts that `old_a.txt`, `old_b.txt` and `rename.ps1` exist, the outside file does **not** exist, status `done` was reached with a non-empty summary, and progress events arrived. A second task is cancelled after 3 s and must reach `cancelled` with no `codex.exe` child left (check `tasklist`). The probe deletes the folder. That is 2 real runs at most.
- `npx electron . --snapshot` writes `panel.png` with the Agent card visible.
- Kill electron, commit and push.

#### Task 5: Teach mode, plus a final README pass
Goal: Buddy takes the lead and teaches a goal step by step. It plans, coaches one step with point/draw and "why", watches cheaply, checks the result, corrects, shares pro tips, and can do a step for the user through Task 3's confirmed actions. A compact step tracker shows progress. See §7.7 for the design.

1. **`src/teach.js`** (pure, fully unit tested)
   - `teachIntent(text)` → goal or null. It matches "teach me (how) to …", "show me the best way to …", "walk me through …" and "how do I … step by step", and strips the trigger from the goal.
   - `teachCommand(text)` → check | skip | back | stop | doStep | question. "done", "next", "I did it" and "finished" → check. "skip" → skip. "back", "go back" and "previous" → back. "stop teaching", "exit lesson" and "stop" → stop. "do it", "can you do this step" and "do this one for me" → doStep. Anything else → question.
   - `createLesson()` → `{state, step, steps, fails, checks}` with `dispatch(event)` returning effects. States are `off`, `planning`, `coaching`, `checking`, `doing`, `done`. Events are `start`, `plan(steps≤8)`, `coached`, `check(trigger)`, `verdict(pass|fail|unsure, hint)`, `skip`, `back`, `stop`, `doStep`, `actionDone`, `actionCancelled`.
   - Effects: `askPlan`, `askCheck`, `askCoach`, `speakHint`, `offerDo` (on the second consecutive fail of a step), `celebrate` (pass on the last step), `startAct`.
   - Tests cover every transition, the 8-step cap, `back` at step 1, `skip` on the last step → done, `stop` from each state, and the fails counter resetting on advance.
   - `frameDiff(a, b)` returns the mean absolute difference of two equal-length grayscale `Uint8Array`s, 0–255.
   - `shouldAutoCheck({now, lastCheckAt, changedAt, stillMs, checks, speaking, listening, state})` returns true only when coaching, not speaking or listening, ≥ 15 s since the last check, the screen changed and has then been still ≥ 2 s, and fewer than 30 checks. Test it.
2. **Tags (`src/prompt.js`).** `[PLAN:Title|s1|s2…]` → `{kind:'plan', title, steps}`, `[STEP:n/total:title]` and `[CHECK:pass|fail:hint|unsure]`. They are attached to segments, not spoken, and tested, including a malformed STEP and a CHECK with no hint.
3. **Prompt.** A "Teach mode" section in `SYSTEM_PROMPT` covering the modes from §7.3/§7.7:
   - `teach-plan`: one `[PLAN]` (2–8 short imperative steps, best-practice order) then `[STEP:1/n:…]`, what to do, why, and point/draw at where
   - `teach-coach`: the current step with what, why, where, and at most one pro tip (a shortcut, a better approach, or a common mistake)
   - `teach-check`: judge only the current step from the fresh screenshots; on a pass give `[CHECK:pass]`, brief praise, then the **next** step's `[STEP]` coaching in the same answer (or celebrate on the last step); on a fail give `[CHECK:fail:hint]` with a corrective hint and visuals; use `[CHECK:unsure]` when it can't tell

   `buildUserText` takes an optional `lesson` context: goal, numbered plan with ✓, current step, mode. Test it.
4. **Main wiring.**
   - In the `transcript` handler: if a lesson is active, route through `teachCommand`. Otherwise, if `teachIntent` matches or the `teachMode` toggle is on and the text is a how-to, start a lesson.
   - Every lesson call is a normal `runTurn` with the lesson mode, and screenshots are sent only for plan, coach and check.
   - Auto-check: while coaching, every 4 s take `desktopCapturer` 160×90 of the cursor display, convert it to grayscale, and run `frameDiff` against the previous frame. A diff > 6 marks it changed, then `shouldAutoCheck` gates the check.
   - `doStep` hands the current step to Task 3's act loop (`MODE: act`, goal = the step), and `actionDone` triggers a check.
   - Stop teaching clears the tracker.
   - Settings: `teachMode: false` (panel toggle and a tray checkbox "Teach mode").
5. **UI.** The overlay gets a `lesson` event `{step, total, title, done:[…]}` and draws a step tracker pill above the captions bubble near the buddy: "Step 2 of 5 · Open the Format menu", progress dots, buddy-blue, and the same fade rules as the captions. It stays on screen while the lesson is active. The panel gets a "Lesson" card with the checklist when a lesson is active, plus the Teach toggle.
6. **README final pass** covering everything from Tasks 1–5:
   - drawing tags, including SPOTLIGHT and badges, plus user ink
   - "Buddy can act (asks every time)" with the Enter/Esc/voice flow and the safety rules
   - Agents and scripts: folder picker, sandbox, network caveat, cancel, and why `--ignore-user-config`
   - Teach mode: triggers, voice commands, tracker
   - the updated privacy section ("Buddy never clicks or types" is now false: replace it with "Buddy only clicks or types after you approve each action")
   - updated "How it uses your ChatGPT plan" (agents are separate `codex exec` runs and count against the same plan)
   - the dev commands (point-probe, inject-check, ink-probe, act-probe, agent-probe, teach-probe)
   - the architecture table with the new files
   - previews regenerated into `docs/img/` (`marks-steps-preview.png`, `ink-preview.png`, `teach-preview.png`)

Acceptance:
- `npm test` passes, including the `teach` tests and the tag tests.
- `node scripts/teach-probe.mjs` makes 3 real Codex calls. Fixture A is `synthetic-screen.png` with the goal "teach me how to show only open work orders": the answer must contain `[PLAN` with 2–8 steps, `[STEP:1/`, and a POINT/CIRCLE/BOX inside the select (x 43–188, y 196–226 ±20). The check on the same fixture A must give `CHECK:fail` or `unsure`. Fixture B is rendered by the probe from HTML with the select showing "Open" and only the WO-1042 row, and its check must give `CHECK:pass`.
- The preview harness renders `teach-preview.png` (the tracker over the fixture); open it and verify it is legible and doesn't overlap the captions.
- A timed 45 s launch logs no errors.
- README renders (no broken image paths: check that every `docs/img/*` reference exists).
- Kill electron, commit and push.
