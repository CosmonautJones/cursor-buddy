// Everyday helpers (SPEC §8.8): what a short utterance asks for, parsed locally. Pure, unit tested with a fixed
// `now`. reminderIntent -> {at, text}; recallIntent -> {fromDate, toDate, label}; clipboardIntent,
// summarizeIntent, replyIntent -> true/false; cancelReminderIntent -> true/false.
const { similar } = require('./learned');

// Whisper writes "Remind me in 20 minutes to call Sam." and "at 3 p.m."; strip what doesn't carry meaning.
const norm = text => String(text || '').replace(/[’‘]/g, "'").replace(/\b([ap])\.\s?m\b\.?/gi, '$1m').replace(/[.!?]+\s*$/, '').replace(/\s+/g, ' ').trim();
const POLITE = /^(?:(?:hey|hi|ok|okay|so|um|uh|buddy|please|can you|could you|would you|will you|go ahead and)\b[\s,]*)*/i;

const WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, 'twenty five': 25, thirty: 30, forty: 40, 'forty five': 45, fifty: 50, sixty: 60, ninety: 90, 'a couple of': 2, 'a couple': 2, 'a few': 3 };
const NUM = `\\d+(?:\\.\\d+)?|a couple of|a couple|a few|twenty[- ]five|forty[- ]five|${Object.keys(WORDS).filter(w => !/ /.test(w)).sort((a, b) => b.length - a.length).join('|')}`;
const UNIT = 'seconds?|secs?|minutes?|mins?|hours?|hrs?';
const PART = `(?:${NUM})\\s*-?\\s*(?:${UNIT})(?:\\s+and\\s+a\\s+half)?`;
const DURS = `half an hour|an? hour and a half|${PART}(?:\\s*(?:,|and)?\\s*${PART})?`;
const UNIT_MS = u => (/^s/.test(u) ? 1000 : /^m/.test(u) ? 60_000 : 3_600_000);
const num = s => { const k = s.toLowerCase().replace('-', ' '); return k in WORDS ? WORDS[k] : Number(k); };

function durationMs(s) {
  const t = s.toLowerCase();
  if (t === 'half an hour') return 1_800_000;
  if (/^an? hour and a half$/.test(t)) return 5_400_000;
  let ms = 0;
  for (const m of t.matchAll(new RegExp(`(${NUM})\\s*-?\\s*(${UNIT})(\\s+and\\s+a\\s+half)?`, 'gi'))) {
    const n = num(m[1]), unit = UNIT_MS(m[2]);
    ms += (n + (m[3] ? 0.5 : 0)) * unit;
  }
  return Math.round(ms);
}

const pad = n => String(n).padStart(2, '0');
const localDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const at = (base, days, h, m) => { const d = new Date(base); d.setDate(d.getDate() + days); d.setHours(h, m, 0, 0); return d.getTime(); };

// The time of a reminder: a duration ("in 20 minutes"; timers also "for 10 minutes", "a 10 minute timer") or
// a clock time ("at 3pm", "at 15:30", "tomorrow at 9", "tonight at 8"; plain "tomorrow" is 9:00). Clock times
// without am/pm mean the next one to come (3:30 -> 3:30 or 15:30); past times roll to tomorrow.
// -> {at, spans: [[start, end]...]} (what to cut out of the text) or null.
function findWhen(t, now, timer) {
  // "in"/"after" first; "for" ("set a timer for 10 minutes", "a reminder for 10 minutes") only when there is neither.
  const dur = new RegExp(`\\b(?:in|after)\\s+(${DURS})\\b${timer ? `|\\b(${DURS})\\s*-?\\s*timer\\b` : ''}`, 'i').exec(t)
    || new RegExp(`\\bfor\\s+(${DURS})\\b`, 'i').exec(t);
  if (dur) { const ms = durationMs(dur[1] || dur[2]); if (ms > 0) return { at: now + ms, spans: [[dur.index, dur.index + dur[0].length]] }; }
  if (timer) return null;
  const dayM = /\b(tomorrow|tonight|this (?:morning|afternoon|evening))(?:\s+(morning|afternoon|evening|night))?\b/i.exec(t);
  const clockM = /\bat\s+(noon|midnight|(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?(?:\s*o'?clock)?)(?!\s*(?:%|percent|minutes?|hours?))\b/i.exec(t);
  if (!dayM && !clockM) return null;
  const spans = [dayM, clockM].filter(Boolean).map(m => [m.index, m.index + m[0].length]);
  const day = (dayM?.[1] || '').toLowerCase(), part = `${day} ${(dayM?.[2] || '').toLowerCase()}`;
  const tomorrow = day === 'tomorrow' ? 1 : 0;
  if (!clockM) return day === 'tomorrow' && !/afternoon|evening|night/.test(part) ? { at: at(now, 1, 9, 0), spans } : null;
  const word = clockM[1].toLowerCase();
  let h, m = 0, ambiguous = false;
  if (word === 'noon') h = 12;
  else if (word === 'midnight') h = 0;
  else {
    h = Number(clockM[2]); m = Number(clockM[3] || 0);
    const ampm = (clockM[4] || '').toLowerCase();
    if (h > 23 || m > 59 || (ampm && (h < 1 || h > 12))) return null;
    if (ampm) h = (h % 12) + (ampm === 'pm' ? 12 : 0);
    else if (h >= 1 && h <= 12 && !/^0/.test(clockM[2])) {
      if (/afternoon|evening|night|tonight/.test(part)) h = (h % 12) + 12;
      else if (/morning/.test(part)) h %= 12;
      else ambiguous = true;
    }
  }
  if (ambiguous) {
    if (tomorrow) return { at: at(now, 1, h <= 6 ? h + 12 : h % 12 === 0 ? 12 : h, m), spans }; // tomorrow at 9 -> 9 am, at 5 -> 5 pm
    const am = at(now, 0, h % 12, m), pm = at(now, 0, (h % 12) + 12, m);
    const next = [am, pm].find(x => x > now);
    return { at: next ?? at(now, 1, h <= 6 ? h + 12 : h % 12 === 0 ? 12 : h, m), spans };
  }
  const today = at(now, tomorrow, h, m);
  return { at: today > now ? today : at(now, tomorrow + 1, h, m), spans };
}

// The user's words, from Buddy's side: "call my mom" -> "call your mom".
const SWAP = { my: 'your', me: 'you', mine: 'yours', myself: 'yourself', "i'm": "you're", "i'll": "you'll", "i've": "you've", i: 'you' };
const swapPronouns = s => s.replace(/\b(my|me|mine|myself|i'm|i'll|i've|i am|i)\b/gi, w => (w.toLowerCase() === 'i am' ? 'you are' : SWAP[w.toLowerCase()]));

const REMIND_LEAD = /^(?:remind me|set (?:a |an |me a )?reminder|add (?:a )?reminder|make (?:a )?reminder)\b/i;
const TIMER_LEAD = /^(?:(?:set|start|make|put on|give me)\s+(?:a |an |me a )?)?(?:(?:[\w-]+\s*-?\s*){1,3}(?:seconds?|minutes?|mins?|hours?)\s*-?\s*)?timer\b/i;

// "remind me in 20 minutes to call Sam", "remind me to stretch at 3:30", "remind me tomorrow at 9 to pay rent",
// "set a timer for 10 minutes" (text 'timer') -> {at: epoch ms, text, timer?}. No time, or not a reminder -> null.
function reminderIntent(text, now = Date.now()) {
  const t = norm(text).replace(POLITE, '');
  const timer = TIMER_LEAD.test(t) && !REMIND_LEAD.test(t);
  if (!timer && !REMIND_LEAD.test(t)) return null;
  const when = findWhen(t, now, timer);
  if (!when || !(when.at > now)) return null;
  if (timer) return { at: when.at, text: 'timer', timer: true };
  let rest = t;
  for (const [a, b] of when.spans.sort((x, y) => y[0] - x[0])) rest = `${rest.slice(0, a)} ${rest.slice(b)}`;
  rest = rest.replace(REMIND_LEAD, '').replace(/\s+/g, ' ').trim()
    .replace(/^(?:for|of|,)\s*/i, '').replace(/^to\s+/i, '').replace(/\s+(?:to|that|about)$/i, '').replace(/^[,\s]+|[,\s]+$/g, '');
  return { at: when.at, text: swapPronouns(rest).slice(0, 200) || 'reminder' };
}

// "cancel my reminder", "cancel the timer", "never mind the reminder", "stop the timer".
const cancelReminderIntent = text => /^(?:cancel|delete|remove|clear|stop|forget|never mind|nevermind|turn off)\s+(?:my|the|that|this)?\s*(?:next\s+)?(?:reminder|timer|alarm)s?(?:\s+please)?$/i.test(norm(text).replace(POLITE, ''));

const clockText = ms => { const d = new Date(ms), h = d.getHours(); return `${h % 12 || 12}:${pad(d.getMinutes())} ${h < 12 ? 'AM' : 'PM'}`; };
const durText = ms => { const min = Math.round(ms / 60_000); if (ms < 60_000) return `${Math.round(ms / 1000)} seconds`; if (min < 60) return `${min} minute${min === 1 ? '' : 's'}`; const h = Math.floor(min / 60), m = min % 60; return `${h} hour${h === 1 ? '' : 's'}${m ? ` ${m} minute${m === 1 ? '' : 's'}` : ''}`; };
const remindWhat = text => (/^(?:that|about)\b/i.test(text) ? text : `to ${text}`);

// What Buddy says back: "Okay, timer set for 10 minutes." / "Okay, at 3:20 PM I'll remind you to call Sam."
function reminderSpeech(r, now = Date.now()) {
  if (r.timer) return `Okay, timer set for ${durText(r.at - now)}.`;
  const days = Math.round((at(r.at, 0, 0, 0) - at(now, 0, 0, 0)) / 86_400_000);
  const when = `${days === 1 ? 'tomorrow ' : days > 1 ? `on ${localDate(new Date(r.at))} ` : ''}at ${clockText(r.at)}`;
  return `Okay, ${when} I'll remind you ${remindWhat(r.text)}.`;
}
// What fires: the toast's body and the spoken line.
const reminderLine = (r, missed) => (r.timer ? `Your timer is done${missed ? ' (missed earlier)' : ''}.` : `Reminder${missed ? ', missed earlier' : ''}: ${r.text}.`);

// "clean up what I copied", "fix the text in my clipboard", "turn what I copied into a table".
const clipboardIntent = text => /\b(clipboard|what i(?:'ve)? (?:just )?copied|what i have copied|the (?:text|stuff|thing) i (?:just )?copied|copied (?:text|stuff))\b/i.test(norm(text));

// "summarize this", "sum up what's on screen", "what's this page about", "give me the gist". Not the clipboard.
const summarizeIntent = text => {
  const t = norm(text);
  return !clipboardIntent(t) && /\b(summari[sz]e|summary|sum (?:this |it |that )?up|tl ?;? ?dr|the gist|rundown|what(?:'s| is) (?:this|the) (?:page|article|email|document|doc|thread|post|screen) about)\b/i.test(t);
};

// "draft a reply saying I'll be there", "write a response to this email", "reply to him that ...". Not "send".
const replyIntent = text => {
  const t = norm(text);
  return /\b(draft|write|compose|type up|prepare)\b.{0,40}\b(repl(?:y|ies)|response|answer|email|message)\b|\b(reply|respond|write back|answer) to (?:this|that|the|him|her|them|it)\b|^(?:reply|respond)\b/i.test(t);
};

// "what was I doing yesterday", "what did I work on last week", "what was I up to on Monday"
// -> {fromDate, toDate, label} as local YYYY-MM-DD dates (inclusive), or null.
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
function recallIntent(text, now = Date.now()) {
  const t = norm(text).toLowerCase();
  if (!/\b(?:what|which)\b.*\b(?:was i|were we|did i|did we|have i been|i was|i did)\b.*\b(?:doing|do|working on|work on|up to|busy with|on about)\b|\bremind me what i (?:did|was doing|worked on)\b/.test(t)) return null;
  const day = n => localDate(new Date(at(now, n, 12, 0)));
  if (/\bday before yesterday\b/.test(t)) return { fromDate: day(-2), toDate: day(-2), label: 'the day before yesterday' };
  if (/\byesterday\b/.test(t)) return { fromDate: day(-1), toDate: day(-1), label: 'yesterday' };
  if (/\b(?:today|this morning|this afternoon|earlier)\b/.test(t)) return { fromDate: day(0), toDate: day(0), label: 'today' };
  if (/\blast week\b|\bthis past week\b|\bpast (?:7|seven) days\b/.test(t)) return { fromDate: day(-7), toDate: day(-1), label: 'last week' };
  const wd = new RegExp(`\\b(?:on |last )?(${DAYS.join('|')})\\b`).exec(t);
  if (wd) {
    const back = ((new Date(now).getDay() - DAYS.indexOf(wd[1]) + 7) % 7) || 7; // the most recent one before today
    return { fromDate: day(-back), toDate: day(-back), label: `on ${wd[1][0].toUpperCase()}${wd[1].slice(1)}` };
  }
  return null;
}

// Drawings (SPEC §10.7): whole short phrases only (like teach.js's lesson commands), the POLITE lead stripped, so
// "keep it simple" or "show me the settings again" are questions, not commands.
const markPhrase = alts => new RegExp(`^(?:${alts})(?:\\s+(?:please|now|buddy|thanks|thank you))*$`);
const markText = text => norm(text).toLowerCase().replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ').trim().replace(POLITE, '').trim();
const REPLAY = markPhrase("show me again|show me that again|show that again|show it again|again|replay|replay that|replay it|draw it again|draw that again|one more time|say that again|say it again|do that again");
const KEEP = markPhrase('keep it|keep that|keep those|keep them|keep these|keep it there|pin it|pin that|pin those|pin them|leave it|leave it there|leave that there|leave them there|leave those there');
const CLEAR = markPhrase("clear it|clear that|clear them|clear those|clear|clear the drawings|clear the drawing|clear drawings|clear the marks|clear the screen|never mind|nevermind|that's enough|thats enough");
const NEXT = markPhrase("next|next one|what's next|whats next|what is next");
const replayIntent = text => REPLAY.test(markText(text));
const keepIntent = text => KEEP.test(markText(text));
const clearIntent = text => CLEAR.test(markText(text));
const nextIntent = text => NEXT.test(markText(text));
// The local drawing command for a transcript, or null (a question for the model). lesson: a lesson runs ("next"
// and "that's enough" keep their lesson meaning); replayable: the latest answer drew something; persistent: drawings
// that stay up are showing (Learner, "keep it"), the only ones "next" moves on from.
function drawingCommand(text, { lesson = false, replayable = false, persistent = false } = {}) {
  if (keepIntent(text)) return 'keep';
  if (replayIntent(text)) return replayable ? 'replay' : null;
  if (lesson) return null;
  if (clearIntent(text)) return 'clear';
  return persistent && nextIntent(text) ? 'next' : null;
}

// Buddy learns you (SPEC §11.4). ruleIntent: a whole utterance the user says outright to teach a standing rule
// ("from now on keep answers short", "never use the ribbon in Word, use shortcuts", "stop drawing so much"), not a
// question -> {text, here} or null. text is their own words with the lead kept ("Always explain shortcuts."); here:
// it names the current app (appName, "in Word …"), so it is stored for this app only.
// A trailing softener ("please", "now", "for a second") never makes a rule; "stop …ing" needs a habit word ("stop
// drawing so much", "stop explaining the basics to me"), so "stop sharing my screen" stays a request. asked: Buddy's
// last answer (within 90 s) ended in a question, so "I prefer the shortcut" answers it and is no rule.
const SOFTENERS = /(?:[\s,]+(?:please|now|right now|for (?:a|one) (?:sec|second|moment|minute)|buddy|thanks|thank you))+$/i;
const RULE_LEAD = /^(?:from now on|next time|always|never(?! ?mind\b)|stop \w+ing\b(?=.*\b(?:so much|so often|all the time|every time|always|anymore|any more|when|whenever|unless|before|after|to me)\b)|i prefer|i like it when|i'd prefer|i would prefer)\b[\s,:]*(.*)$/i;
const PREFER_LEAD = /^(?:i prefer|i like it when|i'd prefer|i would prefer)\b/i;
function ruleIntent(text, appName = '', { asked = false } = {}) {
  const raw = String(text || '').trim();
  if (/\?\s*$/.test(raw)) return null;
  const t = norm(raw).replace(POLITE, '').replace(SOFTENERS, '');
  const m = RULE_LEAD.exec(t);
  if (!m || !/[a-z]{2,}/i.test(m[1]) || /^(?:mind|again|ever|before)$/i.test(m[1]) || (asked && PREFER_LEAD.test(t))) return null;
  const said = `${t.charAt(0).toUpperCase()}${t.slice(1)}.`;
  const words = s => ` ${String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
  const name = words(appName).trim(), said2 = words(t);
  const here = !!name && ['in', 'on', 'with', 'for', 'using'].some(p => said2.includes(` ${p} ${name} `));
  return { text: said, here };
}

// correctionIntent: "that was wrong", said in a whole short utterance or as its lead: "no", "nope", "wrong",
// "that's wrong", "not that (one)", "the other one", "wrong one", "that's not it", "I meant …", "no, I wanted …".
// -> {right} (the words after the lead, '' for none) or null. "no worries", "no thanks", "nope, that's fine", "no, I'm
// all set", "I meant to ask …" are not. asked: Buddy's last answer ended in a question, so a bare "no" answers it.
const NO_LEAD = /^(?:no|nope|nah)\b[\s,.!:;-]*/i;
const WRONG_LEAD = /^(?:that's wrong|that is wrong|that's not it|that is not it|that's not right|that is not right|that's not what i (?:meant|wanted|asked)|wrong one|that's the wrong one|wrong(?=[\s,.!:;-]*$|[,.!:;-])|not that one|not that(?=[\s,.!:;-]*$|[,.!:;-])|not this one|the other one|i meant(?! to (?:ask|say|know|see|check)\b)|i mean(?=[\s,]+(?:the|that|this|not)\b)|i wanted(?! to (?:know|ask|see|say|check)\b)|i said(?! (?:thanks|thank you|ok|okay)\b))\b[\s,.!:;-]*/i;
const NOT_WRONG = /^(?:worries|worry|problem|prob|probs|thanks|thank you|thank|idea|clue|rush|need|way|doubt|more|longer|it's (?:fine|ok|okay|good|alright|all right)|that's (?:fine|ok|okay|good|all|it|alright|all right|right|correct|perfect|great)|i'm (?:good|fine|ok|okay|done|all set)|all good|good|fine|ok|okay|that's it|all set|(?:i |you )?got it|i've got it|not (?:now|yet|right now|today)|(?:maybe )?later|just (?:curious|asking|wondering|checking)|i was just|that (?:works|helps|helped|was (?:it|right|good|great|perfect|helpful))|that'll do|sounds good|perfect|great|cool|never ?mind|cancel|stop|next|leave it|i'll do it|i can do it)\b/i;
const contract = s => s.replace(/\bthat is\b/gi, "that's").replace(/\bit is\b/gi, "it's").replace(/\bi am\b/gi, "i'm").replace(/\bthat will\b/gi, "that'll").replace(/\bi will\b/gi, "i'll");
function correctionIntent(text, { asked = false } = {}) {
  const raw = String(text || '').trim();
  if (/\?\s*$/.test(raw)) return null;
  const t = norm(raw).replace(POLITE, '');
  if (!t || t.split(' ').length > 20) return null;
  let rest = t, lead = false;
  for (let no = NO_LEAD.exec(rest); no; no = NO_LEAD.exec(rest)) { // every leading no: "no no, that's right"
    rest = rest.slice(no[0].length);
    if (NOT_WRONG.test(contract(rest))) return null;
    lead = true;
  }
  const wrong = WRONG_LEAD.exec(rest);
  if (wrong) { rest = rest.slice(wrong[0].length); lead = true; }
  if (!lead) return null;
  const right = rest.replace(/^(?:it's|its|it was|it is)\s+/i, '').replace(/[,.!\s]+$/, '').trim().slice(0, 100);
  return asked && !wrong && !right ? null : { right };
}

// A polite decline of an offered action ("no thanks", "not now", "maybe later", "hold on"): no sign it was wrong.
const DECLINE = /^(?:(?:no|nope|nah)\b[\s,.!]*)?(?:thanks|thank you|worries|need|not (?:now|yet|right now|today)|(?:maybe )?later|never ?mind|hold on|wait|cancel|stop|i'm good|all good|i'll do it|i can do it|i've got it|i got it|leave it)\b/i;
const declineIntent = text => {
  const t = contract(norm(text).replace(POLITE, ''));
  return !!t && (DECLINE.test(t) || (NO_LEAD.test(t) && !correctionIntent(t)));
};

// A re-ask (SPEC §11.4.2, signal 4): an answer-turn question like the previous one (similar >= 0.7) within 120 s.
// prev: {text, at, did} of the previous answer turn's question, when that answer finished and its action's label.
// Only a question counts, and not after an action: "scroll down" twice is the same request again, not a re-ask.
const REASK_MS = 120_000;
const QUESTION_FORM = /^(?:how|where|what|what's|whats|why|which|who|when|can|could|is|are|does|do|did|should)\b/i;
const reaskIntent = (text, prev, now = Date.now()) => !!prev?.text && !prev.did && now - prev.at <= REASK_MS
  && (/\?\s*$/.test(String(text || '').trim()) || QUESTION_FORM.test(norm(text).replace(POLITE, ''))) && similar(text, prev.text) >= 0.7;

module.exports = { replayIntent, keepIntent, clearIntent, nextIntent, drawingCommand, reminderIntent, cancelReminderIntent, reminderSpeech, reminderLine, clipboardIntent, summarizeIntent, replyIntent, recallIntent, durationMs, localDate, ruleIntent, correctionIntent, declineIntent, reaskIntent, REASK_MS };
