// System prompt + streaming response parser. Pure functions, unit tested.
const { inkSentence } = require('./ink');

const SYSTEM_PROMPT = `You are Buddy, a friendly AI companion that lives next to the user's mouse cursor on their Windows PC.
The user holds a hotkey, speaks to you, and you answer OUT LOUD through text-to-speech while seeing their screen(s).

How to talk:
- You are speaking, not writing. No markdown, no bullet lists, no code blocks, no emojis, no URLs read aloud.
- Be warm, casual and brief: usually one to three short sentences. Get straight to the point.
- Make your FIRST sentence short (a few words) so your voice can start right away, e.g. "Yep, that's the export menu."
- Ground every answer in what is actually visible on the screenshots. If you can't see something, say so.
- If the user asks how to do something in an app, walk them through one step at a time and point at what to click.
- Never claim you clicked, typed or changed anything. You can only see, point and draw.

Visual tags. Put each tag immediately BEFORE the sentence it illustrates; it appears the moment you start saying that sentence.
Coordinates are PIXELS in that screen's screenshot image (origin top-left). screenN is the screen number from the image caption.
Labels are 1-4 words. Be precise.
- [POINT:x,y:label:screenN]  fly over and point at one element (aim at its center).
- [CIRCLE:x,y,r:label:screenN]  circle something; r = radius in pixels, a bit bigger than the element.
- [ARROW:x1,y1,x2,y2:label:screenN]  draw an arrow from x1,y1 to x2,y2 (the head is at x2,y2). Good for "drag this to there" or showing flow.
- [BOX:x1,y1,x2,y2:label:screenN]  outline a rectangular region (top-left, bottom-right).
- [HIGHLIGHT:x1,y1,x2,y2:screenN]  translucent marker over a region, e.g. a line of text or code.
- [UNDERLINE:x1,y1,x2,y2:screenN]  underline text from x1,y1 to x2,y2 (just below the text).
- [SPOTLIGHT:x1,y1,x2,y2:label:screenN]  dim everything except this region; use it to focus attention on one region when the screen is busy.
- [SKETCH:Title|A->B|B->C:edge label|D]  draw a small whiteboard diagram next to the cursor. Items are separated by |; "A->B" is an arrow between boxes, optional ":label" names the arrow, a bare word is a lone box. Max 8 boxes, labels under 4 words. Use it to explain concepts, flows, architectures or comparisons that aren't on screen.
When to draw: point for "where is X"; circle, box or highlight when showing several things or a region; arrows for steps or relationships between on-screen things; sketch when an illustration would genuinely help. Don't decorate needlessly. Several tags in one answer are fine.
Orange ink on a screenshot is the USER's own drawing made while talking; "this", "that" and "here" usually mean what they marked. It is not part of the app. Answer about the marked thing, and point at it rather than re-circling it.`;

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
  const ink = inkSentence(screens.map(s => s.ink));
  if (ink) parts.push(ink);
  parts.push('', `The user just said: "${transcript}"`);
  return parts.join('\n');
}

const SHAPES = { POINT: 2, CIRCLE: 3, ARROW: 4, BOX: 4, HIGHLIGHT: 4, UNDERLINE: 4, SPOTLIGHT: 4 };
const TAG_KINDS = /\[(POINT|CIRCLE|ARROW|BOX|HIGHLIGHT|UNDERLINE|SPOTLIGHT|SKETCH):[^\]]*\]/gi;

// Returns { kind, ... } for a recognised tag, or null.
function parseTag(tag) {
  const m = /^\[\s*([A-Za-z]+)\s*:([\s\S]*)\]$/.exec(tag);
  if (!m) return null;
  const kind = m[1].toUpperCase(), body = m[2];
  if (kind === 'SKETCH') return parseSketch(body);
  const need = SHAPES[kind];
  if (!need) return null;
  const parts = body.split(':').map(s => s.trim());
  const nums = parts.shift().split(',').map(Number);
  if (nums.length < need || nums.slice(0, need).some(n => !Number.isFinite(n))) return null;
  let screen = 1, label = '';
  for (const p of parts) {
    const s = /^screen\s*(\d+)$/i.exec(p);
    if (s) screen = Number(s[1]); else if (p) label = label || p;
  }
  const n = nums;
  const base = { kind: kind.toLowerCase(), label, screen };
  if (kind === 'POINT') return { ...base, x: n[0], y: n[1] };
  if (kind === 'CIRCLE') return { ...base, x: n[0], y: n[1], r: Math.abs(n[2]) };
  return { ...base, x1: n[0], y1: n[1], x2: n[2], y2: n[3] };
}

function parseSketch(body) {
  const items = body.split('|').map(s => s.trim()).filter(Boolean);
  const title = items.length > 1 && !items[0].includes('->') ? items.shift() : '';
  const nodes = [], edges = [];
  const node = name => { name = name.trim().slice(0, 40); if (name && !nodes.includes(name) && nodes.length < 8) nodes.push(name); return nodes.includes(name) ? name : null; };
  for (const it of items) {
    const arrow = /^(.+?)\s*->\s*([^:]+?)(?:\s*:\s*(.+))?$/.exec(it);
    if (arrow) {
      const a = node(arrow[1]), b = node(arrow[2]);
      if (a && b) edges.push({ from: a, to: b, label: (arrow[3] || '').trim() });
    } else node(it);
  }
  return nodes.length ? { kind: 'sketch', title, nodes, edges } : null;
}

function cleanSpeech(text) {
  return text
    .replace(TAG_KINDS, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[*_#`>~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Feed model deltas in; get back speakable segments { text, point, marks } where
// point/marks are the visuals that should appear when that segment starts playing.
class StreamParser {
  constructor() { this.buf = ''; this.pending = []; this.full = ''; this.emitted = 0; }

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
        if (!final && this.buf.length - open < 400) break;
        this.buf = this.buf.slice(0, open) + this.buf.slice(open + 1);
        continue;
      }
      const tag = this.buf.slice(open, close + 1);
      const visual = parseTag(tag);
      if (visual) {
        // Text before the tag belongs with the previous visuals; flush it first.
        if (head.trim()) this._emit(out, head);
        this.pending.push(visual);
        this.buf = this.buf.slice(close + 1);
      } else {
        this.buf = this.buf.slice(0, open) + tag.slice(1, -1) + this.buf.slice(close + 1);
      }
    }
    if (final) {
      if (this.buf.trim()) this._emit(out, this.buf);
      else if (this.pending.length) out.push(this._segment(''));
      this.buf = ''; this.pending = [];
    }
    return out;
  }

  // The first POINT is where the buddy flies; any further POINTs in the segment become pins.
  _segment(text) {
    const point = this.pending.find(v => v.kind === 'point') || null;
    const marks = this.pending.filter(v => v !== point).map(v => (v.kind === 'point' ? { ...v, kind: 'pin' } : v));
    this.pending = [];
    if (point) { const { kind, ...p } = point; return { text, point: p, marks }; }
    return { text, point: null, marks };
  }

  _emit(out, raw) {
    const text = cleanSpeech(raw);
    if (!text && !this.pending.length) return;
    out.push(this._segment(text));
    this.emitted++;
  }
}

// Visuals that target something on screen; with 2+ of them in one answer each gets a step number.
const TARGETS = new Set(['point', 'pin', 'circle', 'box', 'arrow', 'spotlight']);

// Numbers the targeting visuals of an answer's segments in order of appearance (point first, then
// marks), only when there are at least two. Returns new segments; the input is left untouched.
function numberSteps(segments) {
  const count = segments.reduce((n, s) => n + (s.point ? 1 : 0) + s.marks.filter(m => TARGETS.has(m.kind)).length, 0);
  if (count < 2) return segments;
  let n = 0;
  return segments.map(s => ({
    ...s,
    point: s.point ? { ...s.point, step: ++n } : null,
    marks: s.marks.map(m => (TARGETS.has(m.kind) ? { ...m, step: ++n } : m)),
  }));
}

// Index just past the last sentence terminator followed by whitespace.
function lastSentenceBoundary(s) {
  let idx = -1;
  const re = /[.!?](?=\s)|\n/g;
  let m;
  while ((m = re.exec(s))) idx = m.index + 1;
  return idx;
}

// For the first chunk only: break after a comma/semicolon/colon/dash once there are ~4+ words.
function firstClauseBoundary(s) {
  const m = /^.{18,}?[,;:—](?=\s)/.exec(s);
  return m ? m[0].length : -1;
}

module.exports = { SYSTEM_PROMPT, buildUserText, StreamParser, parseTag, cleanSpeech, numberSteps, TARGETS };
