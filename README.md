# Cursor Buddy

A voice + vision AI companion that lives next to your mouse cursor on Windows, in the spirit of [Clicky](https://www.heyclicky.com/).

**Hold `Ctrl + Alt` (or Right Alt, or Ctrl+Space), ask a question out loud, let go.** Buddy looks at your screen(s), answers out loud, and flies over to **point at the thing** it's talking about.

The brain is **your existing Codex / ChatGPT plan**, reached through the official `codex app-server`. No OpenAI API key and no per-token billing. Ears (Whisper) and voice (Kokoro) run **locally on your GPU**, so speech costs nothing and your audio never leaves the machine.

## Quick start

Needs Windows 10/11, Node 22+ and a ChatGPT plan.

1. **Double-click `Start-Buddy.cmd`.** It installs what's missing (npm packages, the Electron binary, the Codex CLI), asks you to sign in to Codex with ChatGPT if needed, and launches Buddy.
2. **Hold `Ctrl + Alt`, ask, let go.**

The first launch downloads about 700 MB once (Electron plus the Whisper and Kokoro models). After that Buddy is ready in a few seconds.

From a terminal instead: `npm install`, then `npm start` (the first run downloads Electron, about 100 MB). `Start-Buddy.cmd --check` only prints PASS/FAIL per check and exits 0 or 1.

```
 hold Ctrl+Alt ──► mic ──► Whisper small.en (WebGPU, local) ──► transcript
                                                                  │
 release ──► screenshot every display ────────────────────────────┤
                                                                  ▼
                         codex app-server (ChatGPT sign-in, warm, pre-created thread)
                                       │ streams tokens
                                       ▼
            StreamParser: clauses/sentences + [POINT:x,y:label:screenN] tags
                 │                                           │
                 ▼                                           ▼
     Kokoro-82M TTS (WebGPU, local)            overlay: buddy flies along an arc
     sentence N+1 synthesizes while N plays    to the target and shows a label
```

## Drawing on your screen

Besides pointing, Buddy annotates and illustrates while it talks. Each mark draws itself in, hand-drawn style, the moment Buddy starts the sentence it belongs to.

| Tag the model emits | What you see |
|---|---|
| `[POINT:x,y:label:screenN]` | the buddy flies over and points, with a label |
| `[CIRCLE:x,y,r:label:screenN]` | a hand-drawn circle around something |
| `[ARROW:x1,y1,x2,y2:label:screenN]` | a curved arrow ("drag this here", "this feeds that") |
| `[BOX:x1,y1,x2,y2:label:screenN]` | an outlined region |
| `[HIGHLIGHT:x1,y1,x2,y2:screenN]` | a yellow marker over text or rows |
| `[UNDERLINE:x1,y1,x2,y2:screenN]` | a wavy underline |
| `[SKETCH:Title\|A->B:label\|B->C\|D]` | a whiteboard card next to your cursor with boxes and arrows, for concepts that aren't on screen |

Marks clear when you ask the next question, or about 9 s after Buddy stops talking.

![annotation preview](docs/img/marks-preview.png)

`npx electron scripts/preview/main.js` renders that preview, plus `captions-preview.png` (the captions bubble) and `buddy-hidden-preview.png` (the buddy hidden while idle with always-show off), into the git-ignored `test-results/`. The pictures in this README live in `docs/img/`. `node scripts/draw-probe.mjs` checks with real Codex calls that the model emits the tags.

## Why it feels fast

- **Speech starts before the answer is finished.** Tokens are streamed and cut into speakable chunks. The first chunk may break at a comma, and each chunk is synthesized while the previous one plays. The model is also told to open with a short sentence.
- **Pointing is in sync with speech.** A `[POINT]` tag fires when the sentence after it *starts playing*, not when it was generated.
- **Nothing cold on the hot path.** The Codex process starts with the app (under a second; its state lives in `%APPDATA%\cursor-buddy\codex-state`), and a fresh thread is always pre-created in the background. Whisper and Kokoro are loaded and warmed up at launch.
- **Captures run in parallel.** Screenshots are taken during transcription.
- **Fast tier.** Defaults to `gpt-6-luna`, low reasoning, `priority` service tier. You can change both in the control panel.
- **Interruptible.** Holding the hotkey again cuts off speech and the in-flight turn (after 250 ms, so a Ctrl+Alt shortcut or AltGr doesn't).

## Setup details

`Start-Buddy.cmd` checks, in order, and fixes what it can:

1. Node 22+ (if missing it prints `winget install OpenJS.NodeJS.LTS` and stops)
2. `npm install`, when `node_modules` is missing or older than `package-lock.json`
3. the Electron binary (npm doesn't fetch it; the launcher runs `node node_modules\electron\install.js`)
4. the Codex CLI (offers `npm i -g @openai/codex`)
5. that Codex is signed in **with ChatGPT** (offers `codex login`)

**Single exe:** `npm run dist` writes `dist\Cursor Buddy <version>.exe`, a portable exe (it still needs the Codex CLI signed in with ChatGPT). Dev and exe share settings, history, logs and the model cache in `%APPDATA%\cursor-buddy`.

### First run
A **Welcome** window walks through four live steps: Codex + ChatGPT (Sign in with ChatGPT opens a terminal running `codex login`; if Codex is missing it shows `npm i -g @openai/codex` with Copy and Install for me), the microphone with a level meter, the speech-model downloads, and a first try. It also opens whenever Codex turns up missing or signed out. Finish or Skip setup closes it for good; reopen it from tray > Setup… or Run setup again.

![onboarding](docs/img/onboarding.png)

A blue triangle now rides next to your cursor. Hold the hotkey and talk; a waveform shows it's listening. Release, and it thinks (spinner), talks, and points.

### Control panel
Left-click the tray icon (right-click for Settings…, Setup…, Open log and Quit). It shows live status for Codex, ears (Whisper) and voice (Kokoro) plus your plan usage, and has:

- the model picker (anything your plan offers with image input) and the Fast tier toggle
- every Kokoro voice, a speed slider and **Preview**
- push-to-talk: **Ctrl+Alt** (default), **Right Alt**, or **Ctrl+Space** (the focused app also receives the space)
- **Captions**: a bubble by the buddy showing what you said and what it's saying
- **Always show buddy**: off, it only appears while listening, thinking, talking or pointing
- launch at login, the last 20 exchanges with *Forget conversation*, and Open log / Run setup again / Quit

![control panel](docs/img/panel.png)

### Troubleshooting
If something is off, Buddy says so next to your cursor when you press the hotkey:

| Hint | Fix |
|---|---|
| `Codex isn't installed` / `sign in to Codex: tray > Setup` | run the Welcome steps, or `Start-Buddy.cmd` |
| `starting Codex…` / `reconnecting to Codex…` | Codex is starting, or restarting itself with backoff; wait a few seconds |
| `that took too long, try again` | no answer within 90 s (a Codex turn also gives up after 60 s of silence) |
| `Codex is rate limited` | your plan's window is used up; the panel shows usage |
| `mic blocked: Windows Settings > Privacy > Microphone` | allow desktop apps to use the microphone |
| `speech model failed` / `Codex error: tray > Open log` | read `%APPDATA%\cursor-buddy\buddy.log` |

### Checks
```powershell
npm test                     # unit tests (parser, settings, hotkey, status, captions, onboarding)
npx electron . --selftest    # Kokoro -> Whisper round trip + one real Codex turn -> test-results/selftest.json, exit 0
                             # (if Codex or the models can't get ready it writes {ok:false, reason} and exits 1)
npx electron . --snapshot    # renders test-results/onboarding.png and panel.png with real status
npm run probe                # Codex streaming latency on a synthetic screenshot
```
The exe takes the same flags and writes to `%APPDATA%\cursor-buddy\test-results`. For `--snapshot`, `BUDDY_SNAPSHOT_SET='{"speed":1.2}'` sends that patch through the panel's `settings:set` first (it is saved), and `BUDDY_SNAPSHOT_PREVIEW=1` plays the voice preview.

## How it works (files)

| File | Role |
|---|---|
| `src/main.js` | Electron main: per-display transparent click-through overlays, hotkey (`uiohook-napi`), screen capture, turn orchestration, Codex supervisor, tray, panel and Welcome windows |
| `src/codex.js` | `codex app-server` JSON-RPC client: ChatGPT-auth only, tools disabled, warm standby threads, streaming deltas, interrupt |
| `src/prompt.js` | System prompt, per-turn context (recent history + screen sizes + cursor position), streaming chunk/point parser |
| `src/engine/*` | Hidden window: mic via AudioWorklet @16 kHz, Whisper + Kokoro in Web Workers on WebGPU, gapless queued playback |
| `src/overlay/overlay.js` | Canvas buddy: spring-follows cursor, waveform/spinner states, bezier-arc flight with label bubble |
| `src/overlay/marks.js` | Animated annotations and the auto-laid-out whiteboard sketch card |
| `src/panel/*` | Control panel window (status, settings, history) next to the tray icon |
| `src/onboarding/*` | Welcome window: live Codex / mic / models / first-try checklist |
| `src/settings.js` | Settings (`settings.json`) and conversation history (`history.json`) stores |
| `src/hotkey.js` | Push-to-talk state machine for the three hotkey choices |
| `src/status.js` | Status hints, plan-usage line and panel placement (pure, tested) |
| `Start-Buddy.cmd` | One-click setup check and launcher |

## Privacy and limits

- Screenshots are taken **only when you release the hotkey**, and go only to Codex under your ChatGPT account. Each question uses a fresh ephemeral thread, and only short text history is carried over. The overlay is excluded from captures.
- The mic opens on your first press and closes after 2 minutes of no use.
- Codex runs with tools, shell, MCP, web search and history disabled. Buddy can only see, point and draw; it never clicks or types.
- Ctrl+Alt+<other key> is treated as a normal shortcut and cancels listening. Holds under 250 ms are ignored.
- Windows only for now. The design is portable, but the hotkey and capture paths were only tested on Windows.

MIT licensed.
