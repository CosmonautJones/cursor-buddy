// System prompt + streaming response parser. Pure functions, unit tested.

const SYSTEM_PROMPT = `You are Buddy, a friendly AI companion that lives next to the user's mouse cursor on their Windows PC.
The user holds a hotkey, speaks to you, and you answer OUT LOUD through text-to-speech while seeing their screen(s).

How to talk:
- You are speaking, not writing. No markdown, no bullet lists, no code blocks, no emojis, no URLs read aloud.
- Be warm, casual and brief: usually one to three short sentences. Get straight to the point.
- Make your FIRST sentence short (a few words) so your voice can start right away, e.g. "Yep, that's the export menu."
- Ground every answer in what is actually visible on the screenshots. If you can't see something, say so.
- If the user asks how to do something in an app, walk them through one step at a time and point at what to click.
- Never claim you clicked, typed or changed anything. You can only see and point.

Pointing:
- You can fly over and point at anything on screen with a tag: [POINT:x,y:short label:screenN]
- x,y are PIXEL coordinates in that screen's screenshot image (origin top-left). N is the screen number from the image caption.
- Put the tag immediately BEFORE the sentence that talks about that thing, so you point while you say it.
- The label is 1-4 words, e.g. [POINT:812,44:Share button:screen1]
- Point whenever it helps the user find something. You may point several times in one answer. Don't point if it doesn't help.
- Be precise: aim at the center of the element.`;

function buildUserText(transcript, history, screens) {
  const parts = [];
  if (history.length) {
    parts.push('Recent conversation (oldest first):');
    for (const h of history) parts.push(`User: ${h.user}\nYou: ${h.assistant}`);
    parts.push('');
  }
  parts.push('Screenshots attached in order:');
  screens.forEach((s, i) => {
    parts.push(`- screen${i + 1}: ${s.width}x${s.height} px${s.hasCursor ? `, the user's cursor is here at about (${s.cursorX}, ${s.cursorY})` : ''}`);
  });
  parts.push('', `The user just said: "${transcript}"`);
  return parts.join('\n');
}

const TAG_RE = /\[POINT:\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*(?::\s*([^:\]]*))?(?::\s*screen\s*(\d+))?\s*\]/i;

function parseTag(tag) {
  const m = TAG_RE.exec(tag);
  if (!m) return null;
  return { x: Number(m[1]), y: Number(m[2]), label: (m[3] || '').trim(), screen: m[4] ? Number(m[4]) : 1 };
}

function cleanSpeech(text) {
  return text
    .replace(/\[POINT:[^\]]*\]/gi, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*_#`>~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Feed model deltas in; get back speakable segments, each optionally carrying the
// point that should fire when that segment starts playing.
class StreamParser {
  constructor() { this.buf = ''; this.pendingPoint = null; this.full = ''; this.emitted = 0; }

  push(delta) {
    this.buf += delta;
    this.full += delta;
    return this._drain(false);
  }

  end() { return this._drain(true); }

  _drain(final) {
    const out = [];
    for (;;) {
      const open = this.buf.indexOf('[');
      // Text before any tag: split into finished sentences.
      const textEnd = open === -1 ? this.buf.length : open;
      const head = this.buf.slice(0, textEnd);
      let cut = lastSentenceBoundary(head);
      // Get the voice going ASAP: the very first chunk may break at a clause.
      if (cut <= 0 && this.emitted === 0) cut = firstClauseBoundary(head);
      if (cut > 0) {
        this._emit(out, head.slice(0, cut));
        this.buf = this.buf.slice(cut);
        continue;
      }
      if (open === -1) break;
      const close = this.buf.indexOf(']', open);
      if (close === -1) {
        // Incomplete tag; wait for more unless it's clearly not a tag.
        if (!final && this.buf.length - open < 120) break;
        this.buf = this.buf.slice(0, open) + this.buf.slice(open + 1);
        continue;
      }
      const tag = this.buf.slice(open, close + 1);
      const point = parseTag(tag);
      if (point) {
        // Text before the tag belongs to the previous point; flush it first.
        if (head.trim()) this._emit(out, head);
        this.pendingPoint = point;
        this.buf = this.buf.slice(close + 1);
      } else {
        this.buf = this.buf.slice(0, open) + tag.slice(1, -1) + this.buf.slice(close + 1);
      }
    }
    if (final) {
      if (this.buf.trim()) this._emit(out, this.buf);
      else if (this.pendingPoint) out.push({ text: '', point: this.pendingPoint });
      this.buf = ''; this.pendingPoint = null;
    }
    return out;
  }

  _emit(out, raw) {
    const text = cleanSpeech(raw);
    if (!text && !this.pendingPoint) return;
    out.push({ text, point: this.pendingPoint });
    this.pendingPoint = null; this.emitted++;
  }
}

// Index just past the last sentence terminator followed by whitespace.
function lastSentenceBoundary(s) {
  let idx = -1;
  const re = /[.!?](?=\s)|\n/g;
  let m;
  while ((m = re.exec(s))) idx = m.index + 1;
  return idx;
}

// For the first chunk only: break after a comma/colon/dash once there are ~4+ words.
function firstClauseBoundary(s) {
  const m = /^.{18,}?[,;:—](?=\s)/.exec(s);
  return m ? m[0].length : -1;
}

module.exports = { SYSTEM_PROMPT, buildUserText, StreamParser, parseTag, cleanSpeech };
