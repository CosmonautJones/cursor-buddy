# Cursor Buddy

A voice + vision AI companion that lives next to your mouse cursor on Windows, in the spirit of [Clicky](https://www.heyclicky.com/).

**Hold `Ctrl + Alt`, ask a question out loud, let go.** Buddy looks at your screen(s), answers out loud, and flies over to **point at the thing** it's talking about.

The brain is **your existing Codex / ChatGPT plan**, reached through the official `codex app-server`. No OpenAI API key and no per-token billing. Ears (Whisper) and voice (Kokoro) run **locally on your GPU**, so speech costs nothing and your audio never leaves the machine.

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

![annotation preview](test-results/marks-preview.png)

`npx electron scripts/preview/main.js` re-renders that preview, plus `test-results/captions-preview.png` (the captions bubble) and `test-results/buddy-hidden-preview.png` (the buddy hidden while idle with always-show off). `node scripts/draw-probe.mjs` checks with real Codex calls that the model emits the tags.

## Why it feels fast

- **Speech starts before the answer is finished.** Tokens are streamed and cut into speakable chunks. The first chunk may break at a comma, and each chunk is synthesized while the previous one plays. The model is also told to open with a short sentence.
- **Pointing is in sync with speech.** A `[POINT]` tag fires when the sentence after it *starts playing*, not when it was generated.
- **Nothing cold on the hot path.** The Codex process starts with the app, and a fresh thread is always pre-created in the background. Whisper and Kokoro are loaded and warmed up at launch.
- **Captures run in parallel.** Screenshots are taken during transcription.
- **Fast tier.** Defaults to `gpt-6-luna`, low reasoning, `priority` service tier. You can change both in the control panel.
- **Interruptible.** Pressing the hotkey again cuts off speech and the in-flight turn immediately.

## Setup

Requirements: Windows 10/11, Node 22+, a GPU with WebGPU (CPU/WASM fallback works but is slower), and the Codex CLI signed in with ChatGPT.

```powershell
npm i -g @openai/codex   # if you don't have it
codex login              # choose "Sign in with ChatGPT"

git clone https://github.com/CosmonautJones/cursor-buddy
cd cursor-buddy
npm install
npm start
```

The first launch downloads about 600 MB of speech models (Whisper small.en + Kokoro) into the app cache. The tray tooltip shows progress. Later launches are instant.

A blue triangle now rides next to your cursor. Hold **Ctrl+Alt** and talk; a waveform shows it's listening. Release, and it thinks (spinner), talks, and points.

### Control panel
Left-click the tray icon to open it (right-click for Settings…, Setup…, Open log and Quit). It shows live status for Codex, ears (Whisper) and voice (Kokoro) plus your plan usage, and has the model picker (anything your plan offers with image input), the Fast tier toggle, every Kokoro voice with a speed slider and **Preview**, the push-to-talk choice (Ctrl+Alt, Right Alt or Ctrl+Space), captions / always-show buddy / launch at login, the last 20 exchanges with *Forget conversation*, and Open log / Run setup again / Quit.

![control panel](test-results/panel.png)

On first run (or whenever Codex is missing or signed out) a **Welcome** window walks through four live steps: Codex + ChatGPT (Sign in with ChatGPT opens a terminal running `codex login`; if Codex is missing it shows `npm i -g @openai/codex` with Copy and Install for me), the microphone with a level meter, the speech-model downloads, and a first try. Reopen it from tray > Setup… or Run setup again.

![onboarding](test-results/onboarding.png)

`npx electron . --snapshot` boots without the hotkey or overlays, waits for everything to warm up and writes `test-results/onboarding.png` and `test-results/panel.png`. `BUDDY_SNAPSHOT_SET='{"speed":1.2}'` sends that patch through the panel's `settings:set` first (it is saved to `settings.json`), and `BUDDY_SNAPSHOT_PREVIEW=1` plays the voice preview.

### Self-test
```powershell
npx electron . --selftest
```
This loads everything and synthesizes a phrase with Kokoro, then transcribes it back with Whisper. It also sends your current screen to Codex once and writes timings to `test-results/selftest.json`.

```powershell
npm test          # parser unit tests
npm run probe     # Codex streaming latency on a synthetic screenshot
```

## How it works (files)

| File | Role |
|---|---|
| `src/main.js` | Electron main: per-display transparent click-through overlays, Ctrl+Alt hold detection (`uiohook-napi`), screen capture, turn orchestration, tray |
| `src/codex.js` | `codex app-server` JSON-RPC client: ChatGPT-auth only, tools disabled, warm standby threads, streaming deltas, interrupt |
| `src/prompt.js` | System prompt, per-turn context (recent history + screen sizes + cursor position), streaming chunk/point parser |
| `src/engine/*` | Hidden window: mic via AudioWorklet @16 kHz, Whisper + Kokoro in Web Workers on WebGPU, gapless queued playback |
| `src/overlay/overlay.js` | Canvas buddy: spring-follows cursor, waveform/spinner states, bezier-arc flight with label bubble |
| `src/overlay/marks.js` | Animated annotations and the auto-laid-out whiteboard sketch card |
| `src/panel/*` | Control panel window (status, settings, history) next to the tray icon |

## Privacy and limits

- Screenshots are taken **only when you release the hotkey**, and go only to Codex under your ChatGPT account. Each question uses a fresh ephemeral thread, and only short text history is carried over. The overlay is excluded from captures.
- The mic opens on your first press and closes after 2 minutes of no use.
- Codex runs with tools, shell, MCP, web search and history disabled. Buddy can only see, point and draw; it never clicks or types.
- Ctrl+Alt+<other key> is treated as a normal shortcut and cancels listening. Holds under 250 ms are ignored.
- Windows only for now. The design is portable, but the hotkey and capture paths were only tested on Windows.

MIT licensed.
