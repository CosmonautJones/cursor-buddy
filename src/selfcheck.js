// Self-checks (SPEC §11.7): does a lesson still hold? The turn it came from is asked again (its kept screenshot,
// its question, mode answer, access ask, a learned block with only this lesson) in one model call that is only
// parsed, never acted on. It fails when the answer repeats what was wrong; when the lesson's right names a
// control, that control has to come up. judge and jpegSize are pure and unit tested.
const fs = require('node:fs');
const path = require('node:path');
const { buildUserText, StreamParser, cleanSpeech } = require('./prompt');
const { actionLabel } = require('./actions');
const { firstSentences } = require('./agents');
const { similar, learnedBlock } = require('./learned');

// 'click Save As' and a POINT at 'Save As' name the same control: compare with the verb off too.
const VERB = /^(?:click|double-click|right-click|press|type|scroll|drag|point at)\s+/i;
const near = (a, b) => Math.max(similar(a, b), similar(String(a).replace(VERB, ''), String(b).replace(VERB, '')));

// labels: what the answer pointed at or proposed; said: its first sentence. -> {result: pass|fail|unknown, label}.
function judge(lesson, { labels = [], said = '' } = {}) {
  const label = labels[0] || said;
  const repeated = [...labels, said].find(c => c && near(c, lesson.wrong) >= 0.6);
  if (repeated) return { result: 'fail', label: repeated };
  if (!lesson.right) return { result: 'pass', label };
  const hit = labels.some(l => near(l, lesson.right) >= 0.5);
  if (hit) return { result: 'pass', label };
  return { result: VERB.test(lesson.right) ? 'fail' : 'unknown', label }; // a named control that didn't come up fails
}

// {width, height} of a baseline or progressive JPEG (the SOFn segment), or null.
function jpegSize(buf) {
  if (!buf || buf.length < 4 || buf[0] !== 0xFF || buf[1] !== 0xD8) return null;
  for (let i = 2; i + 9 < buf.length;) {
    if (buf[i] !== 0xFF) return null;
    const m = buf[i + 1];
    if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return null;
}

const TARGET = /\[(?:POINT|CLICK|DOUBLECLICK|RIGHTCLICK)!?:[^\]]*?:([^\]:]+)(?::screen\d+)?\]/gi;
// -> {id, result, label}, or null: no shot (skipped), the shot is gone or unreadable, or the call was interrupted
// (a real turn took the brain). ask: per-call brain options (model, effort, serviceTier).
async function selfCheck(lesson, brain, shotsDir, { appName = '', ask = {} } = {}) {
  if (!lesson?.shot) return null;
  let buf;
  try { buf = fs.readFileSync(path.join(shotsDir, lesson.shot)); } catch { return null; }
  const size = jpegSize(buf);
  if (!size) return null;
  const parser = new StreamParser();
  const text = buildUserText(lesson.ask, [], [{ ...size, hasCursor: false }], 'answer', null, { access: 'ask', learned: learnedBlock([lesson], appName) });
  const r = await brain.ask({ text, images: [`data:image/jpeg;base64,${buf.toString('base64')}`], onDelta: d => parser.push(d), ...ask });
  if (r.status === 'interrupted') return null;
  parser.end();
  const raw = r.text || parser.full;
  const labels = [...(parser.action ? [actionLabel(parser.action)] : []), ...[...raw.matchAll(TARGET)].map(m => m[1].trim())];
  const said = firstSentences(cleanSpeech(raw), 1).slice(0, 100);
  return { id: lesson.id, ...judge(lesson, { labels, said }) };
}

module.exports = { selfCheck, judge, jpegSize };
