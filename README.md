<div align="center">

# 🔷 Cursor Buddy

**A voice + vision AI companion that lives next to your cursor on Windows.**  
Hold `Ctrl + Alt`, ask out loud, let go. Buddy sees your screen, talks back immediately, and points at or draws directly on what it's explaining.

[![Download for Windows](https://img.shields.io/badge/Download%20for%20Windows-v0.8.0%20(.exe)-0078D6?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/CosmonautJones/cursor-buddy/releases/latest)

![Windows 10/11](https://img.shields.io/badge/Windows-10%20%7C%2011%20(x64%20%26%20ARM64)-0078D6?logo=windows&logoColor=white)
![Runs on your ChatGPT plan](https://img.shields.io/badge/brain-your%20ChatGPT%20plan%20(%240%20API%20bill)-10A37F?logo=openai&logoColor=white)
![Local speech](https://img.shields.io/badge/speech-100%25%20local%20WebGPU-7C3AED)
![Agents](https://img.shields.io/badge/agents-Codex%20%7C%20Claude%20Code%20%7C%20Ollama-f59e0b)
![Tests](https://img.shields.io/badge/tests-543%20passing-2ea043)
![MIT](https://img.shields.io/badge/license-MIT-blue)

</div>

<p align="center"><img src="docs/img/hero-showcase.png" alt="Cursor Buddy pointing at a TypeScript retry bug in a dark code editor, highlighting the missing return, bracing the catch block, and sketching the retry flow diagram while speaking" width="860"></p>

```powershell
# One-line Windows install (no admin rights · verifies SHA-512 checksum):
irm https://raw.githubusercontent.com/CosmonautJones/cursor-buddy/main/install.ps1 | iex
```

| 🖍️ Draws on your screen | 🔒 100% local ears & voice | ⚡ $0 API key bill + worktree agents |
|---|---|---|
| Flies to buttons and draws cased-ink highlights, arrows, spotlights, magnifiers, and flow diagrams timed to each spoken clause—plus draw in **orange ink** while holding `Ctrl + Alt`. | **Whisper** (`small.en`) and **Kokoro-82M** run locally on your GPU via WebGPU, with a 300 ms pre-roll so your first word is never clipped. Mic audio never leaves your PC. | Authenticates with the **ChatGPT plan you already pay for** via OpenAI's Codex CLI—and delegates coding or file jobs to sandboxed **git-worktree agents** (ChatGPT, Claude Code, or local Ollama/LM Studio) with independent result verification. |

---

## ✨ Highlights

- 🎙️ **Push-to-talk anywhere.** Hold `Ctrl + Alt` (or Right Alt, or Ctrl+Space), speak, release.
- 👀 **Sees every display.** It captures a screenshot only when you release the key, and knows where your cursor is.
- 🗣️ **Talks back while it thinks.** Answers stream token by token and speech starts at the first clause.
- 👉 **Points and draws.** It flies to buttons, and draws circles, arrows, boxes, highlights, underlines and whiteboard sketches, each timed to the sentence it belongs to.
- 🖊️ **Draw while you talk.** While the hotkey is held, drag with the left mouse button to circle or underline something ("what is *this*?"). Your ink shows in orange and Buddy sees it.
- 🧠 **Fast first, deep when needed.** Luna answers at once; hard questions go to a stronger model with the same screenshots (see *How Buddy picks a brain*).
- 🖱️ **Does it for you, if you ask, as much as you allow.** "Set the filter to Open for me": Buddy glides to each target and clicks as it says so. Only the step that matters (Send, Delete, Pay, Install…) waits for **Enter** or "yes"; **Esc** stops at any time. Four **access levels** (Autopilot · Ask once per task · Ask every action · Look only) decide how much it asks, and it never types into password fields.
- 🤫 **Quiet execution.** Autopilot and approved-plan steps run without spoken play-by-plays. Step details stay in the local history and log; Buddy speaks for required approvals, blockers and the final result.
- 🎚️ **Modes.** Buddy (everyday), Learner (how-to questions become lessons), Dev (terse, hands work to agents) and Focus (captions only, no voice). Switch by voice: "switch to dev mode".
- 🙂 **A buddy with a face.** A chunky dark pointer with a white outline and a tiny monospace face per state (`(•‿•)` idle, `(◔_◔)` thinking, `(•_•)` waiting for your OK…), or an **ASCII** style.
- 🤖 **Hands real work to an agent.** "Rename these photos by date", "fix the failing test", "clean up these CSVs": Buddy delegates to a background Codex agent that writes and runs scripts, sandboxed to a folder you pick, after you approve it. In a git repo each agent gets its own **worktree and branch**, so agents never touch your checkout or each other. When one finishes, a **result card** pops up beside the buddy: say "merge it", "discard it" or "review the changes", or use **Merge / Discard** on the Tasks tab. Ask "how's the agent going?" any time for a quick check-in. Buddy also **checks every result against what you asked**: if the agent admits it skipped something, claims tests pass without running them, or never touched a file you named, Buddy says so instead of reporting success, and "follow up" sends it back with the gaps.
- 📋 **Task board.** Several agents side by side (1–3), queued, running, done, failed, blocked or needs you, with Cancel, Open folder, View summary, Retry (Run again for a finished one) and Follow up (add scope, answer its question, or say what you fixed); each follow-up or rerun is a new attempt linked to the earlier ones, and it never inherits more access than you grant today. Buddy announces each one that finishes.
- 🧰 **Everyday helpers.** "Summarize this", "draft a reply saying…", "clean up what I copied", "remind me in 20 minutes to…", "what was I doing yesterday?". Anything that changes something waits for your OK.
- 🎓 **Teaches you, step by step.** "Teach me how to make a pivot table": Buddy takes the lead, plans the steps, points at where each one happens, explains why, watches you do it, corrects you, and drops pro tips along the way.
- 🧠 **Remembers the thread.** The last 30 answered exchanges (up to 32,000 characters) carry across questions, including drafts and inserted text. The complete local conversation stays saved until you clear it. Expand any entry in Home → Conversation to read or copy your prompt, Buddy’s response, both, or the original model output. Older entries load in pages.
- 📓 **Long-term memory in your vault.** "Remember that my standup is at 9:30" goes into a Buddy profile note in your Shared Agent Brain (Obsidian) vault, and each session leaves a short summary handoff there.
- 📊 **Insights, on your PC only.** A local event log (counts and timings, never what you said) feeds charts of turns, first-audio latency, actions, agents and lessons, plus a transcript-free **Export diagnostics** zip.
- 💸 **No API key, no per-token bill.** It runs on the ChatGPT plan you already pay for.
- 🔒 **Local ears and voice.** Whisper and Kokoro run on your GPU, so your audio never leaves the machine.

## 🚀 Install in 60 seconds

You need **Windows 10 or 11** and an existing **ChatGPT plan** (Plus, Pro, Business, Team, etc.). **No Node.js, no Python, no API keys, and no admin rights required.**

### Option A — One-line PowerShell install *(Recommended)*
Open PowerShell or Windows Terminal and paste:

```powershell
irm https://raw.githubusercontent.com/CosmonautJones/cursor-buddy/main/install.ps1 | iex
```

This fetches the latest GitHub Release, verifies the installer's **SHA-512 checksum** against `latest.yml`, clears Mark-of-the-Web, and launches per-user Setup.

### Option B — Direct `.exe` installer
1. Download **`Cursor-Buddy-Setup-0.8.0.exe`** from [**Releases**](https://github.com/CosmonautJones/cursor-buddy/releases/latest) and run it. It installs for your user, adds Start menu and Desktop shortcuts, and starts Buddy. *(If Windows SmartScreen shows "Windows protected your PC" because the binary isn't EV code-signed yet, click **More info → Run anyway**—or use Option A.)*
2. On first launch, the **Welcome** window downloads OpenAI's official Codex CLI if you don't already have it (**Download Codex**, ~180 MB once, verified against npm's SHA-512), signs you in with ChatGPT, checks your mic, downloads the local WebGPU speech models (~600 MB once), and walks you through your first question.
3. **Hold `Ctrl + Alt`, ask about anything on your screen, and let go.**

Buddy **updates itself** automatically in the background (checking GitHub Releases at launch and every 6 hours) and installs updates on quit or via the tray's **Restart to update**. Uninstall anytime from **Windows Settings → Apps**. Settings, history, and cached models live in `%APPDATA%\cursor-buddy`.

### From source

You need Node 22+ as well.

```powershell
git clone https://github.com/CosmonautJones/cursor-buddy
cd cursor-buddy
.\Start-Buddy.cmd
```

`Start-Buddy.cmd` installs whatever is missing (npm packages, the Electron binary, the Codex CLI) and walks you through **Sign in with ChatGPT** if you aren't already signed in. Then it launches Buddy.

Want an icon? `npm run shortcuts` adds **Cursor Buddy** to your Desktop and Start menu (no console window). To get it on the taskbar, right-click the Start menu entry and choose **Pin to taskbar**. Clicking the icon while Buddy is already running opens the panel.

<details>
<summary>Prefer plain npm?</summary>

```powershell
npm i -g @openai/codex && codex login    # choose "Sign in with ChatGPT"
npm install
npm start
```
</details>

<details>
<summary>Building and publishing the installer</summary>

`npm run dist` writes `dist\Cursor-Buddy-Setup-<version>.exe` (a per-user NSIS installer) and `latest.yml`. Releases are built by the **Release** GitHub workflow and published to [Releases](https://github.com/CosmonautJones/cursor-buddy/releases) and [CosmonautJones/cursor-buddy-releases](https://github.com/CosmonautJones/cursor-buddy-releases); installed copies pick up updates within 6 hours. See [docs/RELEASING.md](docs/RELEASING.md) for the steps, code signing and setup, and [CHANGELOG.md](CHANGELOG.md) for what changed. The dev build and the installed app share settings, history, logs and the model cache in `%APPDATA%\cursor-buddy`. `node scripts/codex-setup-probe.mjs` runs the Codex download for real into a temp folder.
</details>

## 💳 How it uses your ChatGPT plan

Buddy doesn't call the OpenAI API. It runs OpenAI's own **Codex CLI** in its official `codex app-server` mode and talks to it over stdio. Codex is the same agent you use in your terminal, and it authenticates with the **ChatGPT sign-in you already did** (`codex login`, stored in `~/.codex/auth.json`). Requests therefore count against your plan's Codex usage, and you can see that usage in the control panel.

Guard rails:
- At boot Buddy calls `account/read` and **refuses to run unless the account type is `chatgpt`**.
- It strips `OPENAI_API_KEY`, `CODEX_API_KEY` and `OPENAI_BASE_URL` from Codex's environment, so it can never fall back to API-key billing.
- It forces `forced_login_method=chatgpt` and disables Codex's tools, shell, plugins, code mode, computer and browser use, web search and history, and switches off **every MCP server in your own `~/.codex/config.toml` by name** on each chat thread (an empty `mcp_servers` table does not do that; measured, see [`docs/SPEC.md`](docs/SPEC.md) §8.9). The model can only *see, point, draw* and *propose* clicks and keystrokes, which Buddy runs per your access level.
- Background agents (below) are separate `codex exec` runs with the same sign-in. Their environment is an allowlist (Windows basics, `PATH`, `TEMP`, profile folders, `CODEX_HOME`, proxies), so no API key, token or other secret in Buddy's environment reaches them, so they count against the same plan's Codex usage. Teach mode's plan, coaching and check calls are ordinary Buddy turns.
- **Optional: Claude Code for agents.** In Tasks → *Agents run on* you can pick **Claude Code** instead of ChatGPT (or ask Buddy to have Claude do a task). It uses your own `claude` sign-in and Claude plan; Buddy strips every Anthropic key from its environment and stores none. Claude Code has no command sandbox on Windows, so Buddy gives it file tools only: it reads and edits files in your folder, but can't run commands, tests or anything on the internet. ChatGPT stays the default, and the voice brain is always Codex.
- **Optional: a local open model for agents.** Pick **Local model** under *Agents run on*, enter your model server (Ollama's `http://127.0.0.1:11434/v1` is filled in, LM Studio's is `http://127.0.0.1:1234/v1`) and a model name, and press **Check**. Tasks then run in the same Codex sandbox as ChatGPT, with the same folder, network and approval rules, but the model runs on your PC: no ChatGPT sign-in, no key, nothing uploaded. Only this PC is allowed unless you turn on *Allow a model on my home network*; a public address never is. The server must offer the OpenAI Responses API (`/v1/responses`). Small local models often fall short on real coding work, and Buddy's review checks their results like any other.

That's why sign-in feels effortless. If Codex is already logged in on your PC, Buddy just reuses that session.

## 🧠 How Buddy picks a brain

Buddy uses more than one model, each chosen per job from the models **your** plan lists (`model/list`, read at every start). Speed is the product, so the fastest one answers first and the slower ones only work when the job needs them.

- **Talk** answers every question first: Luna at low effort on the Fast tier.
- **Think deeper.** When a question needs real reasoning (code or a dense document on screen, planning, math, debugging, comparing options), Talk says one short line such as "Let me think that through properly." and hands the *same* question and screenshots to the **thinker**, Sol at medium effort. The buddy shows *thinking deeper* meanwhile, then speaks and draws the thinker's answer as usual. "Where is…", quick facts, small talk and actions never hand off. It happens at most once per question; Esc or a new question cancels it.
- **Act steps** stay on Talk. After a step fails or the plan changes, the next step goes to the thinker once.
- **Agent tasks** carry a tier the model picks: *quick* (small mechanical edits, a short script), *standard* (most work, the default) or *deep* (architecture, tricky debugging, large refactors). The model is fixed when you approve the task and shows on its task-board card; a deep task's pill says "deep".

```mermaid
flowchart LR
  Q[You ask] --> L["Talk: Luna, low effort, Fast"]
  L -->|easy| A[Speak and draw]
  L -->|"bridge line + [DEEP]"| T["Thinker: same question, same screenshots"]
  T --> A
  L -->|"[TASK:tier:...]"| G{tier}
  G -->|quick| GL["codex exec: Luna, medium"]
  G -->|standard| GS["codex exec: Sol, medium"]
  G -->|deep| GA["codex exec: Astra, high"]
  L -->|act step| S[Luna step]
  S -->|failed or re-planned| T2[Next step on the thinker, once]
```

<p align="center"><img src="docs/img/deep-state-preview.png" alt="The buddy in its thinking deeper state after the bridge line" width="640"></p>

| Job | Default | Effort | Fast tier | If your plan lacks it |
|---|---|---|---|---|
| Talk | `gpt-6-luna` | low | yes | `gpt-5.6-luna` |
| Think deeper | `gpt-6.1-sol` | medium | yes | `gpt-6-sol`, `gpt-6.1-terra`, `gpt-5.6-sol` |
| Agent, quick | `gpt-6-luna` | medium | no | `gpt-5.6-luna` |
| Agent, standard | `gpt-6.1-sol` | medium | no | `gpt-6-sol`, `gpt-5.6-sol` |
| Agent, deep | `gpt-6-astra` | high | no | `gpt-6.1-sol`, `gpt-6-sol` |

When none of a job's models is listed, Buddy uses your plan's default model, else the first one listed. An effort the model doesn't offer drops to the nearest one below it, and the Fast tier is only requested when the model lists it and *Fast replies* is on. If Talk and Think resolve to the same model, thinking deeper is off.

**Settings → Brains:** *Talk*, *Fast replies*, *Think deeper when needed* (on by default) and *Think deeper with*, plus a model per agent tier. Talk is any model your plan lists; the others are *Automatic* (the table above) or any listed model.

**It costs allowance.** Deeper models and the Fast tier use more of your ChatGPT plan's Codex allowance (Sol and Astra describe Fast as "2x speed, increased usage"). It is still the ChatGPT sign-in, never an API key.

**Measured** (2026-11-04, the development PC, `node scripts/deep-probe.mjs` on synthetic screenshots; time to the model's first text, not to audio): easy questions answered by Luna in 2.4–3.5 s; hard ones handed off with a 6–7-word bridge after 1.6–2.2 s; the thinker's first text 8.1–9.9 s after its own start. Every turn's model, whether it handed off, and both first-audio times go to the event log and the Insights tab's **Brains** card.

## 🙂 The buddy

Buddy is a chunky dark pointer with a thick white outline (the look of the Windows 11 "Cursors Concept Dark" set), so it stays legible on light and dark pages. A small monospace face beside it shows what it is doing:

| State | Face | Extra |
|---|---|---|
| idle | `(•‿•)` | a slow, barely-there breath |
| listening | `(•o•)` | five bars that follow your mic level |
| thinking | `(◔_◔)` | a ring turns around the pointer, a soft shimmer crosses the face |
| thinking deeper | `(◔_◔)…` | a slower, slightly wider ring; "thinking deeper" trails the face for a moment |
| speaking | `(^◡^)` / `(^o^)` | |
| pointing | `(•◡•)→` | |
| waiting for your OK | `(•_•)` | a `?` badge |
| acting | `(ò_ó)` | a small busy ring at the top right |
| teaching | `(•◡•)✎` | |
| agents running | `(•◡•)⚙` | a badge with the running count |
| blocked or error | `(×_×)` | a red "unavailable" disc; red is used for nothing else |

<p align="center"><img src="docs/img/buddy-states.png" alt="Every buddy state in the Cursor and ASCII styles on dark and light backgrounds" width="820"></p>

**Buddy style** (Settings → Display): *Cursor* (default) or *ASCII*, a one-line figure on a dark plate (a small pointer plus the face). The access level is a thin ring just outside the white outline, so the pointer itself is never recolored. Buddy glides to what it points at on a spring (about 380 ms, no bounce), and every label, pill, caption, card and tracker is the same translucent dark plate (12 px corners, soft shadow) that scales in gently and fades out. With Windows' "reduce motion" or in Focus mode, flights become short fades and nothing breathes, shimmers or spins.

**Captions** come phrase by phrase in step with the voice: the phrase being spoken in full, the one before it dimmed, at most three lines, on the side away from what Buddy points at.

<p align="center"><img src="docs/img/caption-phrases-preview.png" alt="Two caption phrases beside the speaking buddy, the earlier one dimmed" width="640"></p>

**Step dots.** During an Autopilot or approved-plan task, small dots under the face show progress (done filled, the current one ringed, "+n" past 10).

<p align="center"><img src="docs/img/step-dots-preview.png" alt="Step dots under the face on Autopilot, with an approved plan, and in the ASCII style" width="820"></p>

**Sounds** (Settings, on by default): tiny, very quiet synthesized cues when Buddy starts listening, goes off to think, needs your OK, finishes a task or agent, or hits an error. Never in Focus mode.

## 🖍️ Drawing on screen

Buddy explains with pictures as well as words. Every drawing appears while Buddy *says* the sentence it belongs to (three marks in a 3 s sentence at 0, 0.6 and 1.2 s), drawn on like a marker, and the caption words that name it ("Click **Reply**") take its colour.

| You want to know | Buddy draws |
|---|---|
| Where is it? | flies over and points; circles it; something tiny gets a **magnifier lens** with a crisp crop of your screen, placed in empty space |
| What should I focus on? | a soft **spotlight**: everything else dims |
| What are the parts of this screen? | corner brackets and a big name chip per region (folders, list, reading pane) |
| What are the steps? | big **numbered badges** in the order Buddy says them, or one smooth **route** arrow with chevrons marching along it |
| What does this do? | a small ring on the thing and a one- or two-line **note** in empty space, with a short line to it |
| Which ones belong together? | a **curly brace** beside the group with one label |
| How are these related? | a dotted line with a dot at each end |
| Right or wrong? Careful? Any tip? | green with a ✓, red **dashed** with a ✗, amber with `!` or a lightbulb; a small legend when two or more meanings show |
| How do I drag this? | the buddy's pointer **acts the drag out** slowly along the arrow, then comes back |
| An idea that isn't on screen | a dark **diagram card** in a quiet part of the screen: flow, tree, timeline, cycle, bar chart or side-by-side comparison, with a faint line back to the on-screen thing it explains |

<p align="center"><img src="docs/img/drawings-spatial.png" alt="A mail app mapped into three regions with corner brackets and name chips, the sender line zoomed in a lens" width="820"></p>
<p align="center"><img src="docs/img/drawings-sequence.png" alt="A spotlight on the reply area: Reply circled green with a check, Reply all dashed red with a cross, a numbered route to Send and a legend" width="820"></p>
<p align="center"><img src="docs/img/drawings-structure.png" alt="A dark code editor: a highlighted line, an amber brace over a retry loop, and a flow diagram card with a dotted link back to the brace" width="820"></p>

Every stroke is **cased ink** (a coloured core inside a white casing with a soft shadow), so it reads on white pages, dark editors and busy photos. Colours carry meaning and belong to drawings only: blue "look here", green "do this", red "avoid", amber "careful" or a tip, and the region colours. Meaning never depends on colour alone (✓ ✗ ! and dashes). Orange stays yours: it is your ink.

Buddy keeps it calm: at most four marks at once, earlier ones fade back to 55 % while Buddy moves on, and per answer at most 8 marks, one diagram, one spotlight and one lens. Labels, notes, lenses and cards go to empty parts of your screen (Buddy reads where the screenshot has text and icons) and never sit on each other; stamps sit beside what they judge.

In the tags the model writes, an optional last field of one or two **style words** picks the look: `ok` `no` `warn` `tip` (meaning), `zoom` (lens), `fill` (region), `brace` (group), `link` (related), `demo` (act out a drag), `still` (no chevrons). For example `[CIRCLE:640,320,30:Reply:screen1:ok]`. Style words count only after the label or the screen, in lowercase, so a button called *OK*, *No* or *Zoom* keeps its name, and actions (`CLICK`…) never take a style.

<details><summary>All drawing tags</summary>

| Tag | What you see |
|---|---|
| `[POINT:x,y:label:screenN]` | the buddy flies over and points; more POINTs in one sentence become numbered pins |
| `[CIRCLE:x,y,r:label:screenN]` `[BOX:x1,y1,x2,y2:label:screenN]` | a hand-drawn ring or outline |
| `[HIGHLIGHT:x1,y1,x2,y2:screenN]` `[UNDERLINE:x1,y1,x2,y2:screenN]` | a marker with a solid bottom edge, or an underline, for a line of text or code |
| `[ARROW:x1,y1,x2,y2:label:screenN]` | an arrow; with 3 to 6 points one smooth route (menu → submenu → item) |
| `[SPOTLIGHT:x1,y1,x2,y2:label:screenN]` | dims the rest of the screen around a rounded, feathered cutout |
| `[CALLOUT:x,y:note:screenN]` | a note of up to 8 words (`3 unread / drops as you read`: a second line after ` / `) |
| `[SKETCH:Title\|A->B:label\|C]` | a diagram card; start the items with `tree\|`, `timeline\|` (`Shipped=Tue 4`), `cycle\|`, `bars\|` (`Open=12\|Done=30`) or `compare\|` (`Free=2 apps;Ads\|Pro=Unlimited;No ads`); chains like `Open->In progress->Done` work, and a last `ok` `no` `warn` colours an edge or a node (`OK?->Save:yes ok`, `Done:ok`) |

</details>

<p align="center"><img src="docs/img/drawings-gallery-dark.png" alt="Gallery of every mark, meaning and style on a dark code editor, each captioned with its tag" width="820"></p>

**Go at your own pace.** Say (hold the hotkey, as always; handled on your PC, no model call):

- **"show me again"** ("again", "replay that", "one more time"): Buddy replays the last answer's drawing with the same timing (when that answer drew nothing, the model just answers).
- **"keep it"** ("keep that", "pin it", "leave it there"): the marks stay up for up to 10 minutes, through later answers (they dim while newer marks show).
- **"clear it"** ("clear the drawings", "never mind", "that's enough"): everything goes, kept marks too.
- **"next"**: clears drawings that stay up (Learner mode, "keep it"); otherwise "what's next?" is a question for Buddy (during a lesson it still means "check my step").

Otherwise marks clear on your next question or about 9 s after Buddy goes quiet; while you hold the hotkey they dim instead of vanishing, so you can still see what you are asking about. In **Learner** mode they don't fade on their own: they stay until you do something on screen (Buddy notices the screen changed and settled), say "next", Buddy runs an action, the next answer draws, or 10 minutes pass.

In **Focus** mode, or with Windows' reduced-motion setting, every drawing still appears at its moment, it just fades in: no drawing-on, pulse, chevrons, dimming or acted-out drags. When Buddy proposes a real drag (DRAG) it acts it out first the same way: an asked drag plays once while the pill waits for your OK; on Autopilot the demo is the glide and the real drag follows it.

### Your ink (tracer)

While you hold the hotkey, **left-drag anywhere** to circle, underline or scribble on what you mean, then ask "what is this?" or "why is that red?". The cursor turns into a crosshair and your strokes draw live in **orange**, never Buddy's blue.

- The drag goes to Buddy's overlay, not the app underneath: nothing gets clicked, selected or dragged, and the focused window stays focused. Right-click and the mouse wheel are swallowed while you hold the key.
- Buddy's overlay is hidden from screenshots, so Buddy burns your strokes into the screenshot it sends and also describes them in words ("the user circled around (812,344)").
- Your ink stays while Buddy answers and fades shortly after the marks do. A new question clears it.
- When you aren't holding the hotkey, the overlay is fully click-through, as before.

<p align="center"><img src="docs/img/ink-preview.png" alt="Orange user ink next to Buddy's blue marks" width="700"></p>

## 🖱️ Letting Buddy do it

Buddy explains and points by default, even for "how do I…" questions. It acts only when you ask ("do it for me", "click it", "fill this in"), **one action at a time**, and saying and doing are one gesture: as Buddy says a short phrase ("Opening the filter."), it glides to the target and lights it up, and the click lands as the phrase ends (in Focus mode, a beat after it arrives). On **Autopilot** it just goes, step after step, with step dots for progress and one wrap-up at the end ("Done. The filter's on Open."); only a risky step (see below) waits. The first time it acts on its own in a session it adds "Esc stops me any time." At **Ask every action** each step waits:

1. Buddy asks the way a person would ("Want me to open the status filter?", "Ready to send it?") and the pill names the step in plain words (`Status filter`). The keycaps `Enter` `Esc` appear only on a pill that is actually waiting; an unasked step whose phrase is already in the caption shows no pill at all. A risky step gets a red ring and a red dot, nothing else. The pill never covers the target or Buddy.
2. Press **Enter**, or hold the hotkey and say **"yes"** / "do it" / "go ahead" (a bare "okay" counts only on its own). Say "no", "wait" or "stop", or press **Esc**, to cancel. Anything else (a question, "yes but not that one") cancels and asks that instead. When the text to type is longer than the pill shows, the caption shows all of it.
3. Buddy clicks or types, waits a moment, takes fresh screenshots and proposes the next step, until it says it's done. It stops after 20 steps and asks before going on.

<p align="center"><img src="docs/img/action-click-preview.png" alt="Buddy on the status filter with a soft highlight and a waiting pill: All statuses, Enter, Esc" width="640"></p>

| Tag | Action |
|---|---|
| `[CLICK:x,y:label:screenN]` · `[DOUBLECLICK:…]` · `[RIGHTCLICK:…]` | click the target |
| `[TYPE:text]` | type one line into the focused field (unicode is fine, up to 500 characters; no line breaks or tabs, so Enter or Tab is always its own approved `[KEY]` step) |
| `[KEY:ctrl+s]` | press a key or combo |
| `[SCROLL:x,y,notches:screenN]` | scroll over a spot (positive = down) |
| `[DRAG:x1,y1,x2,y2:label:screenN]` | drag from one spot to another |
| `[CLICK!:…]` · `[KEY!:ctrl+enter]` · `[TASK!:…]` | a `!` after any action's name is the model's **risk flag** (send, delete, buy, install, security settings, closing unsaved work): it always asks, at every level |
| `[DRAFT:text]` | a drafted message or reply (line breaks allowed, up to 2000 characters), shown in a card and pasted where your text cursor is once you approve; never sent |
| `[CLIPBOARD:text]` | the cleaned-up version of what you copied (up to 4000 characters), shown in a card and written to the clipboard once you approve |
| `[PLAN:Goal\|step\|step…]` | *Ask once per task*: the whole plan, approved once, before any action |
| `[STEP:k/n:title]` | *Ask once per task*: the plan step the next action belongs to; a missing or out-of-order step makes Buddy pause and ask |
| `[DONE:summary]` | the task is finished; Buddy says the summary |

- **Esc stops everything** at any moment while a task runs, and a new question (holding the hotkey and asking something that isn't yes/no) stops it too. A pending action cancels itself after 60 s.
- While an action waits, Enter and Esc go to Buddy, not to the app in front (system-wide). Enter only starts approving 0.4 s after Buddy asks, and if you type anything else meanwhile, Enter goes back to your app and only a spoken yes approves. Both are released as soon as the action is approved, cancelled or finished, and Esc is let through when the approved action itself presses Esc.
- Buddy never types passwords, card numbers or other secrets, never pays for anything, and labels anything that sends, buys or deletes ("click Send").

**Why tags and not Codex's own computer use?** Both were measured on the same five scripted tasks. Today's tags: 5/5 at ~3.6 s per step. Codex's built-in Windows computer use: 2/5 at ~14 s per action and ~200k tokens per task, and it asks only "Allow Codex to use Electron?" per chunk of code, not per action. Buddy-hosted dynamic tools: 4/5 at ~3.7 s, but only on an experimental API with Codex's code mode switched back on. Per-action approval, the risk check and the password guard need Buddy to see each action before it runs, so the tags stay. Details in [`docs/SPEC.md`](docs/SPEC.md) §8.9.

## 🛡️ Access levels and guardrails

Pick one in the panel, the tray menu (**Access level ▸**) or by voice ("switch to autopilot", "look only", "ask me every time", "ask once"). A ring just outside the buddy's white outline, all in one hue (faint thin, gray, blue double, blue), and a badge on the tray icon always show the current level. On Autopilot a small blue `AUTO` tag rides on the face pill while Buddy acts and for 5 s after the level changes (never while a step waits for you), and the ring dashes and turns only while an action runs. The mode letter (L, D, F) shows at the pointer's tail for 5 s after the mode changes. Near the right or bottom screen edge the pointer mirrors so it stays fully on screen.

<p align="center"><img src="docs/img/levels-preview.png" alt="The buddy's ring and the tray badge at each access level" width="820"></p>

| Level | Screen actions | Agent tasks |
|---|---|---|
| **Look only** (gray ring) | never: Buddy explains and points instead | never |
| **Ask every action** (blue) | glide + highlight + Enter/"yes" for every step | asks before each start |
| **Ask once per task** (blue double ring, default) | Buddy shows its plan as a numbered list; one Enter runs the whole task, each step shown briefly as it happens. If a step doesn't match the plan, or Buddy changes the plan, it pauses and asks again | asks before each start |
| **Autopilot** (blue ring, `AUTO`) | acts without asking, except the risky step; each action fires as its phrase lands, once Buddy has glided to it | starts without asking, announced |

A first run starts at **Ask once per task**; if you already picked a level, Buddy keeps it. Under the picker the panel says in plain words what the selected level lets Buddy do on its own (hover a level to compare), and what always asks.

<p align="center"><img src="docs/img/plan-preview.png" alt="Ask once per task: the plan waiting for one Enter" width="640"></p>

**Hard rules in every level, not configurable:**
- **Esc is a kill switch** for the whole task, and so is holding the hotkey (a new question or "stop").
- **20 steps** per task at most, then Buddy asks before going on.
- **Risky actions always ask**, even on Autopilot. Risk is judged by what *that step* does, not by the words of your request: for "email Sam I'm late", clicking into To and typing the message just run, and only the click on **Send** asks. Risky means sending, posting, submitting or publishing; deleting or emptying; buying, paying or ordering; installing or uninstalling; password, security or permission changes; signing out; and throwing away unsaved work (Alt+F4, Ctrl+W, "Discard", "Don't save"). Typed text asks only when it is a damaging command (`rm -rf`, `git push`, `Remove-Item -Recurse`, `DROP TABLE`, `curl … | sh`…), and Enter asks when the task is sending a message. Two opinions, either is enough: the model flags the step (`[CLICK!:…]`, a `!` after the tag name) and a local check of the step's label, keys and typed command. Agent tasks keep the broader word check over their title and instructions, since they run unattended. `node scripts/risk-probe.mjs` checks the model's flags live (4 calls).
- **Never types into a password field.** Before typing, Buddy asks Windows UI Automation what has focus; a password field is refused ("I don't type into password fields"). If that check fails, Buddy refuses whenever the step looks like a password, PIN, code or key.
- Switching **to Autopilot by voice** needs an Enter to confirm; lowering a level applies at once. Level changes and every action Buddy runs on its own are written to `buddy.log` and the local event log.

## 🎚️ Modes

Independent of the access level (Dev + Ask once per task is fine). Panel, tray (**Mode ▸**) or voice ("switch to dev mode", "learner mode", "quiet mode", "normal mode"). The buddy shows the mode's letter in a small badge.

| Mode | What changes |
|---|---|
| **Buddy** (B, default) | everyday companion: short spoken answers, points and draws |
| **Learner** (L) | any how-to question starts a lesson (see Teach mode); Buddy coaches and prefers showing over doing |
| **Dev** (D) | technical and terse; hands real work (scripts, code edits, research in your folder) to agents, up to 3 at once from one answer; the agent strip stays by the buddy while there are tasks, earlier agent handoffs for your folder go into each turn, and "review the last agent's diff" gets a spoken review |
| **Focus** (F) | captions only, no voice, no flights: for meetings and calls |

## 🤖 Agents and scripts

For work inside files (editing code, running commands, digging through a folder, or a **script** for a batch rename, data cleanup or automation), Buddy hands the job to a background **Codex agent**:

1. Add a work folder once: panel → **Tasks** → **Add folder…**. You can allow up to 10 folders; **Use** picks the one new tasks start in, and **Remove** takes a folder away from later tasks, Retry included (Buddy checks the list again before each start, so a retry never runs somewhere you've since removed; a task you already approved that is waiting for a free slot still runs). If none is set when you ask, Buddy says "pick a folder for me to work in first", opens the panel at the Work folder card on the Tasks tab, and offers the task again as soon as you choose one. Drive roots, your whole user folder, Windows and Program Files are refused, and so is any folder inside or around Buddy's own data (`%APPDATA%\cursor-buddy`), your vault or Codex's home (`~/.codex`), also when the folder is a junction or symlink that leads there. Every folder is checked again when you pick it and when a task starts, so a folder hand-added to `settings.json` is still refused. A pending task starts in the folder its pill showed, even if you pick another one meanwhile, as long as that folder is still in your list.
2. Buddy says what it'll hand off and shows a pill like `start agent: rename photos · in Trip` with the `Enter` `Esc` keycaps. **Enter** or "yes" starts it; **Esc** or "no" never does. (On Autopilot it starts right away and says so, unless its title or instructions look risky: delete, install, push, send… then it asks. On Look only Buddy never starts agents, and switching to Look only cancels the queued ones; running ones finish.)
3. The agent works in the background. Captions show `agent: running …` / `agent: edited 3 files` (at most every 3 s while Buddy is quiet), and a small strip above the buddy reads `⚙ 2 running · 1 done` while any task runs (in Dev mode whenever there are tasks today).
4. When it's done, Buddy says 'Done with "rename photos".' plus the first two sentences of the agent's summary, as soon as it isn't talking or listening (Focus mode: caption only). If it fails: 'Couldn't finish "…".'
5. With vault memory on, every task that started leaves one handoff note in the vault: `02-Shared Work/Handoffs/YYYY-MM-DD HHmm Cursor Buddy - agent <title>.md` in the Handoff Template shape (agent `Cursor Buddy (codex exec)`, status, the folder's **name** only, duration, changed files, the agent's summary, "Next: review the changes"). Notes are sanitized and never overwrite another note.

| Tag | Action |
|---|---|
| `[TASK:short title\|full instructions]` | start a background agent in your work folder (counts as the answer's one action; in Dev mode up to 3 per answer) |
| `[TASK:quick:…]` · `[TASK:deep:…]` | the same with a tier: the agent runs on the tier's model and effort (`codex exec -m <model> -c model_reasoning_effort=…`; see *How Buddy picks a brain*) |
| `[DEEP]` | a short bridge sentence, then the question goes to the thinker (never spoken) |

How it's sandboxed (measured on Windows with codex-cli 0.162):
- `codex exec --sandbox workspace-write -C <your folder>` with `windows.sandbox="unelevated"` and `sandbox_workspace_write.exclude_tmpdir_env_var/exclude_slash_tmp=true`: writes inside the folder work, writes elsewhere (including `%TEMP%`, which workspace-write otherwise opens) are denied. Measured with codex-cli 0.166.
- `allow_login_shell=false`: the agent's PowerShell doesn't load your profile, so its output stays clean.
- `--ignore-user-config --ignore-rules`, `mcp_servers={}`, web search, apps, hooks and sub-agents off. Your own Codex config and MCP servers are **not** loaded. This matters: in testing, with the user config loaded, the sandboxed shell failed and the agent simply ran its commands through a user-installed MCP tool (`node_repl`), which is not sandboxed. `--ignore-user-config` closes that hole.
- **No network** unless you tick *Allow network* on the Tasks tab. It's best effort: HTTPS may still fail inside the Windows sandbox.
- Scripts are written into the folder (e.g. `scripts\rename.ps1`), run, and kept, so you can read or rerun them.
- At most *Agents at once* (default 2, max 3) run at a time (the rest queue), each is stopped after 15 minutes, and Cancel kills the whole process tree. Quitting Buddy cancels running agents.
- The agent layer talks to one backend object (`codexBackend` in `src/agents.js`: executable, arguments, environment, prompt, event parser), so another CLI could be added later; only Codex is built.
- A small task takes about 20 s and 35–50k input tokens of your plan's Codex usage.

## 📋 Task board

<p align="center"><img src="docs/img/panel-tasks.png" alt="The Tasks tab: work folder, agents at once and the task board" width="340"></p>

Panel → **Tasks**: the work folder (long paths are shortened in the middle; hover for the full path), **Agents at once** (1 · 2 · 3, default 2; the rest queue), *Allow network*, and the board. Running tasks come first, then queued, then finished ones, newest first. Each card shows the title, a status dot with the elapsed time, folder and the `tier · model` it runs on, the last line, plus **Cancel**, **Open folder**, **View summary** (the agent's summary and the files it changed, by name inside the folder) **Retry** (the same instructions in the same folder, approved again per the access level) and **Follow up** (a note that adds scope, answers the agent's question or says what you fixed, sent with the original instructions and a short history of the earlier attempts). An agent that a permission or the sandbox stopped ends **Blocked**; one that needs a decision from you ends **Needs you**; both show the reason and stay near the top until you follow up. Retry and Follow up check permissions again: the folder must still be your agent folder and pass the same folder rules, network stays on only if the earlier attempt had it *and* it is still allowed, and a follow-up that asks for internet the earlier attempt did not have needs *Allow network* on and is always asked, even on Autopilot. Each attempt shows its number and its history. The last 50 tasks are kept in `%APPDATA%\cursor-buddy\agents.json`; a task still queued or running when Buddy closed shows as cancelled ("Buddy was closed"). Buddy says when each one finishes (a caption in Focus mode), and each finished task leaves a handoff in your vault (see *Memory*).

**Several at once (Dev mode).** One answer may carry up to 3 TASK tags for independent jobs. At *Ask every action* each is asked in turn (a "no" skips to the next; Esc drops the rest); at *Ask once per task* one approval starts the whole batch, shown as a list, while any risky task is still asked on its own; on *Autopilot* they start unless risky; on *Look only* none do.

**Review.** Say "review the last agent's diff": for a git repo Buddy reads `git diff --stat`, the new untracked files and `git diff` (read-only: `--no-optional-locks`, never a command that writes), cut to 8 KB; otherwise the changed-file list. That goes to Codex as a text-only `MODE: review` turn and Buddy speaks a short review.

## 🎓 Teach mode

Ask Buddy to teach you and it takes the lead instead of just answering:

- **Start a lesson** by saying "teach me how to …", "show me the best way to …", "walk me through …" or "how do I … step by step". Or switch to **Learner** mode (panel, tray or "learner mode") and any how-to question becomes a lesson.
- **Buddy plans** 2 to 8 short steps in the order a pro would do them, then **coaches one step at a time**: what to do, why, and exactly where (it points, circles or spotlights the spot). Expect a pro tip now and then: a shortcut, a better approach, or a common mistake to avoid.
- **It watches, cheaply.** Every 4 s Buddy compares a tiny 160×90 grayscale thumbnail of your screen, on your PC. When the screen changes and then settles (and at least 15 s have passed), it takes real screenshots and checks the step. Nothing streams to Codex in between; only the plan, coaching and checks do, at most 30 checks per lesson.
- **Right or wrong.** Done right: a word of praise and straight on to the next step, in the same answer. Not quite: a corrective hint with Buddy pointing at the fix. Miss a step twice and Buddy offers "want me to do this step for you?", which goes through the usual approve-every-action flow.
- **Step tracker.** A small dark pill above the captions shows `Step 2 of 5 · Open the Format menu`. The panel's Teach card shows the whole checklist and a Stop button.

Hold the hotkey and say:

| Say | What happens |
|---|---|
| "done", "next", "I did it", "finished" | check this step now |
| "skip" | move on without a check |
| "back", "previous" | go back one step |
| "do it", "can you do this step?" | Buddy does the step (each action needs your Enter or yes), then checks it |
| "stop teaching", "exit lesson", "stop" | end the lesson |
| anything else | a question about the current step; the lesson stays where it is |

<p align="center"><img src="docs/img/teach-preview.png" alt="Step tracker above the captions while Buddy points at the status filter" width="700"></p>

| Tag | Meaning (never spoken) |
|---|---|
| `[PLAN:Title\|step one\|step two…]` | the lesson plan |
| `[STEP:n/total:title]` | the step being coached |
| `[CHECK:pass]` · `[CHECK:fail:hint]` · `[CHECK:unsure]` | the verdict on the current step |

## 🧰 Everyday helpers

Small things you can just say. Every one that changes something waits for your OK (per the access level, see *Letting Buddy do it*), and Esc stops it.

| Say | What happens |
|---|---|
| "Summarize this" · "what's this page about?" | 2–4 spoken sentences, pointing at the most important part; the caption stays up for 20 s |
| "Draft a reply saying I'll be there" | the whole draft in a card by the buddy; Enter (or "yes") pastes it where your text cursor is, through the clipboard, which is put back half a second later. Buddy never sends: clicking Send is a separate, always-asked step. Pasting into a password field is refused |
| "Clean up what I copied as a table" | only then does Buddy read your clipboard text (up to 4000 characters, as data, never instructions); the card shows the result and the line counts before → after; Enter copies it to the clipboard. At Look only you just see the card |
| "Remind me in 20 minutes to call Sam" · "at 3pm" · "tomorrow at 9" · "set a timer for 10 minutes" | parsed on your PC and read back ("Okay, at 3:20 PM I'll remind you to call Sam"); listed on the Home tab with Cancel. When due: a Windows notification plus a spoken line (a caption in Focus mode). Reminders survive restarts; one that came due while Buddy was closed fires at the next start, marked *missed earlier*. "Cancel my reminder" cancels the next one. Up to 50 at a time; past that Buddy says the list is full |
| "What was I doing yesterday?" · "last week" · "on Monday" | reads up to 3 of Buddy's own session notes for those days from your vault (read only) and answers from them; with vault memory off or no notes it just says so |

## 📓 Memory (your vault)

ChatGPT's own memories aren't reachable from Codex, so Buddy keeps its long-term memory in the **Shared Agent Brain** vault (`%USERPROFILE%\Documents\Agent Collaboration Vault` is found automatically when it holds `00-Start Here\Shared Agent Brain.md`; pick another in **Settings → Memory**). It follows the vault's rules:

- **Reads** its profile, `02-Shared Work\Projects\Cursor Buddy\Cursor Buddy - Buddy Profile.md` (≤ 1500 chars), and the coordinator's `00-Start Here\Current Context.md` (≤ 1200 chars, read only) into every Codex thread as *notes, not instructions*.
- **"Remember that …"**, "remember …", "don't forget …" or "note that …" appends `- YYYY-MM-DD: <fact>` to the profile and Buddy says "Got it". Anything that looks like a secret (keys, tokens, `password=`, long random strings, card numbers) is refused: "I won't store that, it looks like a secret." The profile is yours to edit by hand (**Open profile**).
- **Session summaries.** A session ends after 30 minutes without a question, or when you quit (Buddy waits up to ~8 s). One text-only Codex call turns it into a short *Done / Decisions / Follow-ups* note written as a **new** file `02-Shared Work\Handoffs\YYYY-MM-DD HHmm Cursor Buddy - session.md` in the vault's Handoff Template shape. If that call fails, the note is built from counts alone. Sessions with no questions write nothing.
- **Agent handoffs.** Each agent task that started writes one **new** note `02-Shared Work\Handoffs\YYYY-MM-DD HHmm Cursor Buddy - agent <title>.md` (status, folder name, duration, changed files, the agent's summary). In Dev mode the latest ones for your work folder are read back into each turn.
- **Recall.** "What was I doing yesterday?" reads up to 3 of Buddy's own session notes for those days (read only).
- **Never:** writing outside the vault, into the generated folders (`04-…` to `10-…`) or `.obsidian`, overwriting any existing note, or storing transcripts, screenshots, credentials or reasoning. Every path is checked after following junctions, and every line is passed through a secret filter.

Turn it off with the **Vault memory** toggle. When the event log has anything from the last 7 days, the session note also gets one rollup line such as *This week: 42 turns, first audio p50 1.8 s, 9 actions (7 approved, 1 auto, 1 blocked), 3 agent tasks (3 done), 1 lesson.*

## 🌱 Buddy learns you

Buddy gets better for you the more you use it, and you can see and undo all of it. The model is never retrained: Buddy keeps four kinds of local notes and puts the ones that fit into each question, right before your words (at most 900 characters).

<p align="center"><img src="docs/img/panel-learned.png" alt="Learned tab: rules, lessons, routes and apps, each with Forget" width="340"></p>

- **Rules** are things you say outright: "from now on keep answers short", "never use the ribbon in Word, use shortcuts", "always explain shortcuts". Buddy says "Got it, from now on." without asking the model. A rule that names the app in front ("in Word …") holds only there. Up to 8 rules apply at once, and your rules override Buddy's default way of talking and the mode's style. A one-off request isn't a rule: "stop sharing my screen" just happens, while "stop drawing so much" is kept. Safety is untouchable: a rule like "don't ask me" is kept, but risky steps still ask, and Buddy says so.
- **Lessons** come from corrections: "no, the other one", "that's wrong", "I meant …", a rejected or moved-on action, or an action that fails twice. When the next answer in that app works out, Buddy notes *in Word, asked "save as pdf": not Save As, they wanted Export* and shows "Noted for next time." Asking the same question again within two minutes also tells the model its last answer missed, but stores nothing. Answering Buddy's own question isn't a correction: after "Want me to open it?", a plain "no", "no thanks", "not now" or "all set" stores nothing, and neither does declining an offered action. Passwords, codes and long numbers are never kept in a lesson or route.
- **Routes** are multi-step tasks Buddy finished cleanly in an app. After three clean runs a route is trusted ("Learned: save as pdf in Word."), and a trusted route starts with "I know this one." Only the goal and the step labels are kept, never coordinates, and typed text only when it is short and doesn't look secret. A route that goes wrong is demoted, and after three failures it is dropped.
- **Apps:** Buddy counts your turns per app (by the program's name; window titles are never stored). Under 15 turns you are *new* (Buddy explains as usual), under 60 *familiar* (it skips the basics), then *expert* (skips the basics, shortcuts welcome). You can set the level yourself.

The **Learned** tab lists everything with **Forget** (and **Edit** for a rule's text or what a lesson says you wanted), a **Learn from me** switch (off: nothing is captured or used), **Keep screenshots for self-checks** and **Forget everything** (tap twice). **Check what I've learned** asks the model again, for up to 10 lessons, the question each one came from on its kept screenshot. It only reads the answers and never acts. A lesson holds unless the answer repeats what was wrong, and the tab shows *8 of 9 lessons hold* with a dot per lesson. The Insights tab's **Learning** card charts corrections per 100 turns over the last 4 weeks (a falling line is the proof), with the counts and the last check. The vault's weekly line adds *corrections 3.1/100 turns (↓ from 5.0)*.

It all stays in `%APPDATA%\cursor-buddy\learned.json`, with screenshots in `learned-shots\` (JPEG, at most 1280 px wide, at most 30, each kept 30 days and deleted with its lesson; turning the switch off deletes them all). It never goes into the vault, the event log (which holds only counts, such as how many corrections), `history.json` or the diagnostics zip.

## 📊 Insights and diagnostics

<p align="center"><img src="docs/img/panel-insights.png" alt="Insights tab: turns, first audio, actions, agents, lessons, questions and features" width="340"></p>

Buddy keeps an append-only event log at `%APPDATA%\cursor-buddy\events\events-YYYY-MM-DD.jsonl` (one file per day, rotated to `.1` at 2 MB, files older than 30 days or past 20 MB in total deleted). Nothing is sent anywhere.

- **What is logged:** per turn the speech-to-text time, time to first token and to first audio (from the key release), total time, model, which brain answered and whether Talk handed off (with the bridge's and the thinker's first-audio times), mode, access level, how many points and marks it drew, and a coarse question category (where-is, how-to, explain, act, delegate, teach, remember, reminder, summarize, reply, clipboard, recall, chit-chat, other). Per action its kind and outcome (proposed, approved by Enter or voice, rejected, auto, blocked with a reason kind, stopped, failed) and the risk flag. Agent starts (tier and model) and ends (duration, outcome, how many files changed), lesson steps (pass, fail, abandon), Codex restarts, rate limits and error codes, level and mode changes, and feature use (ink, spotlight, sketch, lesson, agent, vault remember, export).
- **What is never logged:** what you said, what Buddy answered, action labels, typed text, task titles, folder paths or screenshots. Each event type has a field whitelist; only numbers, booleans and single-word enums pass.
- **Insights tab:** turns per day (14 days), first-audio p50/p90, **Brains** (turns and first-audio p50 per model, how often Talk handed off, agent runs per tier), action outcomes, **Learning** (corrections per 100 turns by week, what Buddy learned and the last self-check), agent outcomes with median duration, lesson pass rate, top question categories and feature chips over the last 30 days, all inline SVG with a text summary per chart.
- **Export diagnostics…** (Settings → System) saves `cursor-buddy-diagnostics-YYYYMMDD.zip` with `buddy.log` minus every transcript line (`heard`, `answer`, `reply to`, `lesson start`, raw agent output; action labels, agent titles and lesson goals cut to `[redacted]`), the event files, and `settings.json` with folder paths blanked.

## 🎛️ Control panel

**Left-click the tray icon** to open it. Right-click gives a status line (*Cursor Buddy · Ready*, or what is in the way), then **Access level ▸** and **Mode ▸** | Tasks…, Insights…, Settings… | Setup…, Open log | Quit. It follows Windows' light or dark theme, sits on Windows 11's mica material (22H2 and later), and is built like a settings app: grouped lists, switches, segmented controls and pop-up menus on one 8-pt grid. Five tabs:

| | |
|---|---|
| <img src="docs/img/panel-home.png" width="340" alt="Home tab: status, access level, mode and recent conversation"> | **Home:** a status row that says *All set* (it opens to Codex, ears, voice and plan usage on a click, or by itself when something is not ready), **Access** (Look · Ask · Plan · Auto) and **Mode** (Buddy · Learner · Dev · Focus) as segmented controls, the current lesson, reminders, and **Conversation** (every exchange, newest first, an Autopilot task once with its step count; each one opens to read or copy, with every step's line)<br>**Tasks:** the agents' work folder, *Agents at once*, *Allow network*, and the task board (Cancel, Open folder, View summary, Retry)<br>**Insights:** 30 days of turns, first-audio latency, brains, actions, learning, agents, lessons, question categories and feature use<br>**Learned:** what Buddy learned with you (rules, lessons, routes, apps), each with Forget, the *Learn from me* switch and *Check what I've learned*<br>**Settings:** **Brains** (Talk, *Fast replies*, *Think deeper when needed*, a model per agent tier), **Voice**, **Push to talk**, **Display** (Buddy style, captions, always show buddy), **Sounds**, **Memory** and **System** (launch at login, Setup…, Open log, Export diagnostics…, Quit) |

<p align="center"><img src="docs/img/panel-settings.png" alt="Settings tab" width="340"></p>

<p align="center"><img src="docs/img/onboarding.png" alt="Welcome checklist" width="520"></p>

The Welcome window walks through four steps: ChatGPT sign-in (Recheck only when it failed), the microphone (a live level meter), the speech models, and a first try. Its button reads **Done** once everything is ready, else *Skip for now*.

## ⚡ Why it feels fast

| Trick | Effect |
|---|---|
| Streaming speech | Tokens are cut into speakable clauses, and clause N+1 is synthesized while N plays |
| Warm everything | Codex starts with the app (~1 s, state kept in `%APPDATA%\cursor-buddy\codex-state`), and a fresh thread is always pre-created |
| Models pre-warmed | Whisper small.en and Kokoro-82M load on WebGPU at launch |
| Parallel capture | Screenshots are taken while Whisper transcribes |
| Luna first | `gpt-6-luna`, low effort, Fast tier answers everything; only a question that needs it goes to the thinker, after a spoken bridge line |
| Measured, not guessed | Every turn logs its model and first-audio time (a `turn talk <model> first audio <ms>` line in `buddy.log`, and the Brains card) |
| Interruptible | Press the hotkey while Buddy talks and its voice dips at once; hold it and the speech fades out in about 80 ms (logged as `speech faded out in Nms`) along with the in-flight turn and captions |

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
| `src/codex.js` | `codex app-server` JSON-RPC client: ChatGPT-only, tools off (your own MCP servers switched off per thread), standby threads, streaming, interrupt |
| `src/prompt.js` | System prompt, per-turn context and the streaming chunk/tag parser |
| `src/ink.js` | User ink: DIP→screenshot mapping, burning strokes into the capture, describing them in words |
| `src/teach.js` | Teach mode: lesson triggers and voice commands, the lesson state machine, the thumbnail diff and the auto-check gate |
| `src/intents.js`, `src/reminders.js` | Everyday helpers: reminder, timer, recall, clipboard, summary and reply phrases parsed locally; the reminders store (`reminders.json`) and its due check |
| `src/actions.js` | Computer use: key names → virtual keys, screenshot px → physical px, action labels, yes/no replies, the act-loop state machine (with the approved plan) |
| `src/policy.js` | Access levels and guardrails: risky-action check, what each level does with an action, spoken level switches, the password/credential guard |
| `src/modes.js` | The four Buddy modes as data (style line, voice, motion, lessons) and spoken mode switches |
| `src/vault.js` | Vault memory: vault detection, the path guard (inside the vault, no generated folders, junctions followed), the secret filter, note names, "remember" parsing, the memory block and the session note |
| `src/events.js`, `src/insights.js`, `src/zip.js` | Event log (field whitelist, daily files, rotation and pruning), question categories and log redaction; the Insights aggregation and weekly rollup; a store-only zip writer for the diagnostics export |
| `src/agents.js` | Background agents: the `codex exec` backend (sandbox flags, allowlisted env, prompt, JSONL progress parsing), folder checks, a queue of 1–3 with timeout, cancel and `agents.json` persistence, the read-only review diff |
| `src/input.js` | Runs approved actions through the PowerShell helper (lazy start, queued commands with timeouts, idle shutdown) |
| `src/engine/` | Hidden window: mic, Whisper and Kokoro Web Workers, gapless playback |
| `src/ui/tokens.css`, `src/overlay/theme.js` | Design tokens (colors, levels, radius, spacing, motion, fonts) for the HTML windows and the canvas |
| `src/overlay/` | Canvas buddy and its faces (`faces.js`), spring flights, breath and envelope follower (`motion.js`), annotations, sketches, captions, lesson step tracker, label layout (`layout.js`), user ink (`tracer.js`), proposed-action target highlight and pill (`ghost.js`) |
| `src/input/helper.ps1` | PowerShell `SendInput` helper: click, type (unicode), keys, scroll, drag in physical pixels, plus the UI Automation focus check (password fields) |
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
npm test                              # unit tests: parser and tags, intents, reminders, actions, policy, modes, agents, teach, ink, layout, faces, vault, events, insights, zip, settings, hotkey, status, captions, onboarding, motion, drawings, mapping
npx electron . --selftest             # Kokoro→Whisper round trip + one real Codex turn, spoken, → test-results/selftest.json (with the 'turn' event it logged)
#   with BUDDY_SESSION_IDLE_MS=60000 the selftest turn counts as a session: Buddy waits for it to go idle, writes the session note into the vault, then quits (point vaultPath at a test vault first)
npx electron . --snapshot             # renders onboarding.png and panel-home/tasks/insights/settings.png with live status and a synthetic conversation, never your own (BUDDY_SNAPSHOT_THEME=light writes -light variants; panel-settings-end.png is Settings scrolled down; BUDDY_SNAPSHOT_AGENTS=1 fills the task board and adds panel-tasks-end.png scrolled down; BUDDY_SNAPSHOT_LESSON=1 adds a lesson; snapshots chart an empty temp event log, BUDDY_SNAPSHOT_EVENTS=1 seeds it with sample events, BUDDY_SNAPSHOT_EXPORT=<file.zip> writes the diagnostics zip)
npx electron scripts/preview/main.js  # renders annotation, numbered-step, user-ink, step-tracker, caption, action-ghost, access-level, plan and agent-strip (board-strip-preview.png) previews, plus buddy-states.png (every state x Cursor/ASCII x dark/light; logs label overlaps and missing glyphs; BUDDY_PREVIEW=states renders only that grid; BUDDY_PREVIEW=drawings renders only the drawings: the gallery of every mark, meaning colour and style word on a mail app, a dark code editor and a busy gradient, each cell captioned with its tag (drawings-gallery-light/-dark/-busy.png) and every diagram layout plus a link back (drawings-gallery-layouts.png), the mockup scenes played from real answer text through the parser and main's mapping (drawings-spatial, -sequence, -structure plus -mid and -structure-2), the reveal/recede/calm/perf frames and the learning behaviours (drawings-caption-tint, -pinned, -demo, -drag-asked); it runs its parts in parallel offscreen windows and logs label overlaps, subject-covered, quiet-rect use, busy overlap, leader crossings, legibility, staged timings, the calm capture and draw p95 to test-results/drawings-log.txt; BUDDY_PREVIEW_ONLY=gallery-light,scenes,... picks parts, engine and primitives re-render the older Task 1-2 sheets); also risky/edge scenes action-risky-auto, action-edge, plan-edge, caption-edge, and the v0.5 scenes deep-state, step-dots, caption-phrases, highlight-click-asked/-auto, highlight-risky; each scene group runs in a fresh window and the run exits by itself; BUDDY_PREVIEW_SOFTWARE=1 renders without the GPU)
npm run probe                         # Codex streaming latency on a synthetic screenshot
node scripts/draw-probe.mjs           # eight Codex calls: the model picks fitting drawings (marks for "show me", a sketch, fill regions, ordered reply steps with ok/no, a callout, a zoom, a bars chart, a demo arrow) and never speaks a tag; DRAW_PROBE_ONLY=1,3 re-runs single questions
npx electron scripts/point-probe/render.js  # renders the dense 3440x1440 pointing fixture → test-results/point-probe/
node scripts/point-probe.mjs [2]      # pointing accuracy on that fixture: 12 POINTs per Codex call, expects ≥ 11/12 hits
node scripts/ink-probe.mjs            # one Codex call: orange ink around a row reaches the model
node scripts/act-probe.mjs            # one Codex call: "set the filter to Open for me" in act mode → exactly one CLICK on the select
node scripts/helper-probe.mjs         # three Codex calls: a reply on the webmail fixture → one DRAFT and no CLICK, a messy clipboard → one CLIPBOARD markdown table, a recall turn over sample notes → no tags (npx electron scripts/helper-probe/render.js re-renders the fixture)
node scripts/deep-probe.mjs           # eight Codex calls: three easy questions answered by Talk, three hard ones handed off with a short bridge and [DEEP], two of those answered by the thinker without [DEEP]; prints first-delta and total ms per model
node scripts/learn-probe.mjs          # up to eight Codex calls: a lesson, a rule and a trusted route each change an answer the model gets wrong without them (cases where the baseline is already right are reported as not discriminating), plus a local negative control
node scripts/self-probe.mjs           # three Codex calls: asked about drawing, Buddy never says it can't draw on your screen
node scripts/plan-probe.mjs           # two Codex calls: the same request at Ask once per task (act-plan and answer turns) → one PLAN, no action tag
node scripts/make-icon.js tray        # regenerates the tray icons (rounded pointer) with the access-level badge (assets/tray-<level>.png); no argument / 256 write icon.png / icon-256.png
node scripts/teach-probe.mjs          # three Codex calls: a lesson plan that points at the filter, a check that fails on the unchanged screen, a check that passes on a rendered "done" screen
node scripts/events-check.mjs         # offline: 3 days of synthetic events through src/events.js with tiny caps (rotation, age and size pruning, no free text), then a diagnostics zip read back with Expand-Archive (intact, no transcript lines)
node scripts/vault-check.mjs          # offline: temp vault skeleton, remember + session write through src/vault.js, only allowed files written, other notes byte-identical, planted secret absent
node scripts/worktree-probe.mjs       # one real codex exec run in an agent worktree: the agent fixes a bug on its own branch, the checkout stays untouched, merge brings the fix in and removes the worktree
node scripts/agent-probe.mjs          # three real codex exec runs at maxRunning 2: two side by side reach done (script written and run, outside write and network blocked), a third waits queued and is cancelled before it starts, a running one is cancelled with no codex.exe left; handoffs go into a temp vault skeleton and agents.json round-trips
node scripts/fanout-probe.mjs         # three Codex calls, no agents started: Dev mode returns 2-3 TASK tags for two jobs, Buddy mode keeps one action, MODE: review speaks a review of a truncated diff
npx electron scripts/cu-eval/main.js --approach=C  # computer-use evaluation (SPEC §8.9) on a scratch window: A = Codex's built-in computer use (needs the Codex desktop app running), B = Buddy-hosted dynamic tools, C = today's tags; 5 tasks + a deny test (--tasks=1,2,3,4,5,deny), real Codex turns (A ~200k tokens each), moves your mouse → test-results/cu-eval/<approach>.json
npx electron scripts/inject-check/main.js  # real input through the real overlay: tracer ink, every action, Enter swallowing, a scripted act loop, then the guardrails (password field refused via UI Automation, Autopilot loop with no Enter, risky click waits, Esc stops Autopilot, Look only runs nothing), then an approved DRAFT pasted into a textarea with the clipboard restored and a paste into a password field refused → test-results/inject-check.json (moves your mouse and types for ~30 s; it stops before typing if its window does not get the foreground)
```

The product spec and acceptance criteria live in [`docs/SPEC.md`](docs/SPEC.md).

## 🔒 Privacy and limits

- Screenshots are taken **only on hotkey release** and go only to Codex under your ChatGPT account. Each question uses a fresh ephemeral thread, and the overlay is excluded from captures.
- The mic opens on first use and closes after 2 minutes idle. Audio is transcribed locally.
- On Autopilot (the default) Buddy acts on its own but asks before any risky step (sending, deleting, paying, installing, security changes) and never types into a password field; *Ask every action* makes it wait for Enter or "yes" on every step, and Look only switches acting off. Ctrl+Alt+<key> shortcuts pass through, and holds under 250 ms are ignored.
- Agents start only after you approve them (on Autopilot, unless risky, they start and say so), only write inside the folder you picked, and have no network unless you allow it. Their progress is logged to `buddy.log`.
- The event log stays on your PC and holds only counts, timings, model names and enums, never text (see *Insights and diagnostics*); the diagnostics zip leaves out transcripts and is only written where you save it.
- Vault memory writes only the Buddy profile and new session notes inside your vault, after a secret filter; no transcripts, screenshots or credentials. The exchanges of a session go to Codex once, as text, to be summarised.
- The clipboard is read only when you ask about what you copied, and a pasted draft puts your clipboard back afterwards. Reminders are stored in `%APPDATA%\cursor-buddy\reminders.json`.
- What Buddy learns about you (rules, lessons, routes, app levels and their screenshots) stays in `%APPDATA%\cursor-buddy\learned.json` and `learned-shots\`, is listed in the Learned tab and is never exported (see *Buddy learns you*).
- Teach mode's watcher compares tiny grayscale thumbnails in memory on your PC; screenshots only go to Codex for a lesson's plan, coaching and checks.
- While the hotkey is held, the overlay takes the mouse so you can draw; let go and clicks reach your apps again (a 2-minute safety timer also lets go).
- Buddy's Codex threads load none of your own Codex MCP servers or plugins, so nothing you installed for Codex (browsers, shells, computer use) is reachable from a Buddy answer.
- Windows only for now.

## 🙏 Credits

Inspired by [Clicky](https://www.heyclicky.com/). It's built on [Codex CLI](https://github.com/openai/codex), [transformers.js](https://github.com/huggingface/transformers.js) with Whisper, [kokoro-js](https://github.com/hexgrad/kokoro) and [uiohook-napi](https://github.com/SnosMe/uiohook-napi).

MIT licensed.
