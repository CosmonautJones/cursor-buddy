<div align="center">

# 🔷 Cursor Buddy

**A voice + vision AI companion that lives next to your cursor.**
Hold a key, ask out loud, let go. Buddy looks at your screen, talks back, and points at or draws on the thing it's talking about.

![Windows 10/11](https://img.shields.io/badge/Windows-10%20%7C%2011-0078D6?logo=windows&logoColor=white)
![Electron 45](https://img.shields.io/badge/Electron-45-47848F?logo=electron&logoColor=white)
![Runs on your ChatGPT plan](https://img.shields.io/badge/brain-your%20ChatGPT%20plan-10A37F?logo=openai&logoColor=white)
![Local speech](https://img.shields.io/badge/speech-100%25%20local%20(WebGPU)-7C3AED)
![MIT](https://img.shields.io/badge/license-MIT-blue)

</div>

<p align="center"><img src="docs/img/marks-preview.png" alt="Buddy circling, highlighting and sketching on screen" width="820"></p>

> **You:** *"How do I make a rocket in this?"* (Tinkercad open)
> **Buddy:** *"Drag this cylinder onto the workplane for the body…"* → flies to the Cylinder shape, then the Cone, then sketches *Body → Nose · Fins · Flame* next to your cursor.
>
> Typical latency on a warm app: **first word in ~1.5–2 s**, full answer in ~2–3 s.

---

## ✨ Highlights

- 🎙️ **Push-to-talk anywhere.** Hold `Ctrl + Alt` (or Right Alt, or Ctrl+Space), speak, release.
- 👀 **Sees every display.** It captures a screenshot only when you release the key, and knows where your cursor is.
- 🗣️ **Talks back while it thinks.** Answers stream token by token and speech starts at the first clause.
- 👉 **Points and draws.** It flies to buttons, and draws circles, arrows, boxes, highlights, underlines and whiteboard sketches, each timed to the sentence it belongs to.
- 🖊️ **Draw while you talk.** While the hotkey is held, drag with the left mouse button to circle or underline something ("what is *this*?"). Your ink shows in orange and Buddy sees it.
- 💬 **Captions** next to the buddy show what you said and what it's saying.
- 🧠 **Remembers the thread.** Short text history carries across questions. *Forget conversation* clears it.
- 💸 **No API key, no per-token bill.** It runs on the ChatGPT plan you already pay for.
- 🔒 **Local ears and voice.** Whisper and Kokoro run on your GPU, so your audio never leaves the machine.

## 🚀 Quick start

You need Windows 10/11, Node 22+ and a ChatGPT plan (Plus, Pro, Business, etc).

```powershell
git clone https://github.com/CosmonautJones/cursor-buddy
cd cursor-buddy
.\Start-Buddy.cmd
```

`Start-Buddy.cmd` installs whatever is missing (npm packages, the Electron binary, the Codex CLI) and walks you through **Sign in with ChatGPT** if you aren't already signed in. Then it launches Buddy. A Welcome window checks your mic, downloads the speech models (~600 MB, once), and has you try your first question.

Then **hold `Ctrl + Alt`, ask, and let go.**

<details>
<summary>Prefer plain npm?</summary>

```powershell
npm i -g @openai/codex && codex login    # choose "Sign in with ChatGPT"
npm install
npm start
```
</details>

<details>
<summary>Single portable .exe</summary>

`npm run dist` writes `dist\Cursor Buddy <version>.exe`. It still needs the Codex CLI signed in with ChatGPT. The dev build and the exe share settings, history, logs and the model cache in `%APPDATA%\cursor-buddy`.
</details>

## 💳 How it uses your ChatGPT plan

Buddy doesn't call the OpenAI API. It runs OpenAI's own **Codex CLI** in its official `codex app-server` mode and talks to it over stdio. Codex is the same agent you use in your terminal, and it authenticates with the **ChatGPT sign-in you already did** (`codex login`, stored in `~/.codex/auth.json`). Requests therefore count against your plan's Codex usage, and you can see that usage in the control panel.

Guard rails:
- At boot Buddy calls `account/read` and **refuses to run unless the account type is `chatgpt`**.
- It strips `OPENAI_API_KEY`, `CODEX_API_KEY` and `OPENAI_BASE_URL` from Codex's environment, so it can never fall back to API-key billing.
- It forces `forced_login_method=chatgpt` and disables Codex's tools, shell, MCP, web search and history. Buddy can only *see, point and draw*.

That's why sign-in feels effortless. If Codex is already logged in on your PC, Buddy just reuses that session.

## 🖍️ Drawing on screen

The model embeds visual tags in its answer. Each tag fires the moment Buddy *starts saying* the sentence it belongs to.

| Tag | What you see |
|---|---|
| `[POINT:x,y:label:screenN]` | the buddy flies over on an arc and points, with a label; more POINTs in the same sentence become pins (small dots with labels) |
| `[CIRCLE:x,y,r:label:screenN]` | a hand-drawn circle |
| `[ARROW:x1,y1,x2,y2:label:screenN]` | a curved arrow ("drag this here") |
| `[BOX:x1,y1,x2,y2:label:screenN]` | an outlined region |
| `[HIGHLIGHT:x1,y1,x2,y2:screenN]` | a yellow marker over text or rows |
| `[UNDERLINE:x1,y1,x2,y2:screenN]` | a wavy underline |
| `[SPOTLIGHT:x1,y1,x2,y2:label:screenN]` | dims the rest of the screen so one region stands out (one at a time) |
| `[SKETCH:Title\|A->B:label\|B->C\|D]` | a whiteboard card with boxes and arrows, for ideas that aren't on screen |

When an answer points at two or more things, each gets a numbered badge (1, 2, 3…) in the order Buddy mentions them, and its label reads "2 · Save". Labels steer clear of each other and of the marks, and a sketch goes beside the cursor wherever it covers the fewest marks.

Marks clear on your next question, or about 9 s after Buddy goes quiet.

### Your ink (tracer)

While you hold the hotkey, **left-drag anywhere** to circle, underline or scribble on what you mean, then ask "what is this?" or "why is that red?". The cursor turns into a crosshair and your strokes draw live in **orange**, never Buddy's blue.

- The drag goes to Buddy's overlay, not the app underneath: nothing gets clicked, selected or dragged, and the focused window stays focused. Right-click and the mouse wheel are swallowed while you hold the key.
- Buddy's overlay is hidden from screenshots, so Buddy burns your strokes into the screenshot it sends and also describes them in words ("the user circled around (812,344)").
- Your ink stays while Buddy answers and fades shortly after the marks do. A new question clears it.
- When you aren't holding the hotkey, the overlay is fully click-through, as before.

## 🎛️ Control panel

**Left-click the tray icon** to open it. Right-click gives Settings…, Setup…, Open log and Quit.

| | |
|---|---|
| <img src="docs/img/panel.png" width="340" alt="control panel"> | **Status:** Codex, ears and voice, plus your plan usage<br>**Model:** anything your plan offers with image input, plus a *Fast* (priority tier) toggle<br>**Voice:** every Kokoro voice, a speed slider and **Preview**<br>**Push-to-talk:** Ctrl+Alt · Right Alt · Ctrl+Space<br>**Display:** captions, *always show buddy*, launch at login<br>**History:** the last 20 exchanges and *Forget conversation* |

<p align="center"><img src="docs/img/onboarding.png" alt="Welcome checklist" width="520"></p>

## ⚡ Why it feels fast

| Trick | Effect |
|---|---|
| Streaming speech | Tokens are cut into speakable clauses, and clause N+1 is synthesized while N plays |
| Warm everything | Codex starts with the app (~1 s, state kept in `%APPDATA%\cursor-buddy\codex-state`), and a fresh thread is always pre-created |
| Models pre-warmed | Whisper small.en and Kokoro-82M load on WebGPU at launch |
| Parallel capture | Screenshots are taken while Whisper transcribes |
| Fast defaults | `gpt-6-luna`, low reasoning effort, `priority` service tier |
| Interruptible | Hold the hotkey again to cut off speech and the in-flight turn |

## 🏗️ Architecture

```mermaid
flowchart LR
  K[Hold hotkey] --> M[Mic · AudioWorklet 16 kHz]
  M --> W[Whisper small.en<br/>WebGPU, local]
  K -- release --> S[Screenshot all displays]
  W --> C
  S --> C[codex app-server<br/>ChatGPT sign-in · warm thread]
  C -- token stream --> P[StreamParser<br/>clauses + visual tags]
  P --> T[Kokoro-82M TTS<br/>WebGPU, local]
  P --> O[Overlay<br/>point · draw · captions]
  T -- segment starts --> O
```

| Path | Role |
|---|---|
| `src/main.js` | Electron main process: overlays per display, hotkey, capture, turn orchestration, Codex supervisor, tray, windows |
| `src/codex.js` | `codex app-server` JSON-RPC client: ChatGPT-only, tools off, standby threads, streaming, interrupt |
| `src/prompt.js` | System prompt, per-turn context and the streaming chunk/tag parser |
| `src/ink.js` | User ink: DIP→screenshot mapping, burning strokes into the capture, describing them in words |
| `src/engine/` | Hidden window: mic, Whisper and Kokoro Web Workers, gapless playback |
| `src/overlay/` | Canvas buddy, flight arcs, annotations, sketches, captions, user ink (`tracer.js`) |
| `src/input/helper.ps1` | PowerShell `SendInput` helper (used by the inject-check harness) |
| `src/panel/`, `src/onboarding/` | Control panel and Welcome window |
| `src/settings.js`, `src/hotkey.js`, `src/status.js` | Settings and history stores, push-to-talk state machine, status hints |
| `Start-Buddy.cmd` | One-click setup check and launcher (`--check` prints PASS/FAIL only) |

## 🩺 Troubleshooting

If something is wrong, Buddy says so next to your cursor when you press the hotkey.

| Hint | Fix |
|---|---|
| `Codex isn't installed` / `sign in to Codex` | Run `Start-Buddy.cmd` or tray → Setup… |
| `starting Codex…` / `reconnecting to Codex…` | Wait a few seconds. Codex restarts itself with backoff |
| `Codex is rate limited` | Your plan's usage window is spent. Check the panel |
| `that took too long, try again` | No answer within 90 s |
| `mic blocked…` | Windows Settings → Privacy → Microphone → allow desktop apps |
| anything else | tray → Open log (`%APPDATA%\cursor-buddy\buddy.log`) |

## 🧪 Development

```powershell
npm test                              # unit tests: parser, ink, settings, hotkey, status, captions, onboarding
npx electron . --selftest             # Kokoro→Whisper round trip + one real Codex turn → test-results/selftest.json
npx electron . --snapshot             # renders the panel and Welcome screenshots with live status
npx electron scripts/preview/main.js  # renders annotation, numbered-step, user-ink and caption previews (logs label overlaps)
npm run probe                         # Codex streaming latency on a synthetic screenshot
node scripts/draw-probe.mjs           # checks that the model emits drawing tags
npx electron scripts/point-probe/render.js  # renders the dense 3440x1440 pointing fixture → test-results/point-probe/
node scripts/point-probe.mjs [2]      # pointing accuracy on that fixture: 12 POINTs per Codex call, expects ≥ 11/12 hits
node scripts/ink-probe.mjs            # one Codex call: orange ink around a row reaches the model
npx electron scripts/inject-check/main.js  # real input through the real overlay → test-results/inject-check.json (moves your mouse for a few seconds)
```

The product spec and acceptance criteria live in [`docs/SPEC.md`](docs/SPEC.md).

## 🔒 Privacy and limits

- Screenshots are taken **only on hotkey release** and go only to Codex under your ChatGPT account. Each question uses a fresh ephemeral thread, and the overlay is excluded from captures.
- The mic opens on first use and closes after 2 minutes idle. Audio is transcribed locally.
- Buddy never clicks or types. Ctrl+Alt+<key> shortcuts pass through, and holds under 250 ms are ignored.
- While the hotkey is held, the overlay takes the mouse so you can draw; let go and clicks reach your apps again (a 2-minute safety timer also lets go).
- Windows only for now.

## 🙏 Credits

Inspired by [Clicky](https://www.heyclicky.com/). It's built on [Codex CLI](https://github.com/openai/codex), [transformers.js](https://github.com/huggingface/transformers.js) with Whisper, [kokoro-js](https://github.com/hexgrad/kokoro) and [uiohook-napi](https://github.com/SnosMe/uiohook-napi).

MIT licensed.
