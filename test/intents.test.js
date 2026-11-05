const test = require('node:test');
const assert = require('node:assert');
const I = require('../src/intents');

// Wednesday 2026-11-04 14:05:00 local time.
const NOW = new Date(2026, 10, 4, 14, 5, 0).getTime();
const local = (d, h, m = 0) => new Date(2026, 10, d, h, m, 0).getTime();
const r = text => I.reminderIntent(text, NOW);

test('reminderIntent: durations, before or after the text', () => {
  assert.deepStrictEqual(r('Remind me in 20 minutes to call Sam.'), { at: NOW + 20 * 60_000, text: 'call Sam' });
  assert.deepStrictEqual(r('remind me to call Sam in 20 minutes'), { at: NOW + 20 * 60_000, text: 'call Sam' });
  assert.deepStrictEqual(r('remind me in an hour to stretch'), { at: NOW + 3_600_000, text: 'stretch' });
  assert.deepStrictEqual(r('remind me in 2 hours to check the oven'), { at: NOW + 7_200_000, text: 'check the oven' });
  assert.deepStrictEqual(r('remind me in half an hour to move the car'), { at: NOW + 1_800_000, text: 'move the car' });
  assert.deepStrictEqual(r('remind me in five minutes to drink water'), { at: NOW + 300_000, text: 'drink water' });
  assert.deepStrictEqual(r('remind me in 1 hour and 30 minutes to leave'), { at: NOW + 5_400_000, text: 'leave' });
  assert.deepStrictEqual(r('remind me in 30 seconds to test this'), { at: NOW + 30_000, text: 'test this' });
  assert.deepStrictEqual(r('Hey Buddy, can you remind me in 10 minutes to text my mom?'), { at: NOW + 600_000, text: 'text your mom' });
  assert.deepStrictEqual(r('set a reminder for 15 minutes to check the build'), { at: NOW + 900_000, text: 'check the build' });
  assert.deepStrictEqual(r('remind me in 20 minutes'), { at: NOW + 1_200_000, text: 'reminder' });
});

test('reminderIntent: clock times; past ones roll to tomorrow; no am/pm means the next one to come', () => {
  assert.strictEqual(r('remind me at 3pm to call Sam').at, local(4, 15));
  assert.strictEqual(r('remind me at 3 p.m. to call Sam').text, 'call Sam');
  assert.strictEqual(r('remind me at 3:30 to call Sam').at, local(4, 15, 30)); // 3:30 am is past, 15:30 is next
  assert.strictEqual(r('remind me at 15:30 to call Sam').at, local(4, 15, 30));
  assert.strictEqual(r('remind me at 9am to call Sam').at, local(5, 9)); // past today -> tomorrow
  assert.strictEqual(r('remind me at 2:00 to call Sam').at, local(5, 14)); // 2:00 and 14:00 have passed: tomorrow, 1-6 read as pm
  assert.strictEqual(r('remind me at 13:00 to eat').at, local(5, 13));
  assert.strictEqual(r('remind me at noon to eat').at, local(5, 12));
  assert.strictEqual(r('remind me tonight at 8 to call mom').at, local(4, 20));
  assert.deepStrictEqual(r('remind me tomorrow at 9 to pay rent'), { at: local(5, 9), text: 'pay rent' });
  assert.strictEqual(r('remind me tomorrow at 5 to pay rent').at, local(5, 17));
  assert.strictEqual(r('remind me tomorrow at 7:45 am to stretch').at, local(5, 7, 45));
  assert.deepStrictEqual(r('remind me tomorrow to call the bank'), { at: local(5, 9), text: 'call the bank' });
  assert.strictEqual(r('remind me to call Sam at 3 o\'clock').at, local(4, 15));
});

test('reminderIntent: timers', () => {
  assert.deepStrictEqual(r('set a timer for 10 minutes'), { at: NOW + 600_000, text: 'timer', timer: true });
  assert.deepStrictEqual(r('Start a 5 minute timer.'), { at: NOW + 300_000, text: 'timer', timer: true });
  assert.deepStrictEqual(r('timer for 90 seconds'), { at: NOW + 90_000, text: 'timer', timer: true });
  assert.deepStrictEqual(r('set a 25-minute timer'), { at: NOW + 1_500_000, text: 'timer', timer: true });
});

test('reminderIntent: not reminders -> null', () => {
  for (const t of ['remind me how to export this', 'remind me what I did yesterday', 'set a timer', 'what time is it', 'can you remind me', 'click the reminder button', 'remind me at 25:00 to x', 'remind me at 13pm to x', '']) {
    assert.strictEqual(r(t), null, t);
  }
});

test('cancelReminderIntent', () => {
  for (const t of ['cancel my reminder', 'Cancel the timer.', 'never mind the reminder', 'okay, delete my next reminder', 'stop the timer please']) assert.strictEqual(I.cancelReminderIntent(t), true, t);
  for (const t of ['cancel', 'cancel the order', 'remind me to cancel my reminder later', 'what reminders do I have']) assert.strictEqual(I.cancelReminderIntent(t), false, t);
});

test('reminderSpeech and reminderLine', () => {
  assert.strictEqual(I.reminderSpeech({ at: local(4, 15, 20), text: 'call Sam' }, NOW), "Okay, at 3:20 PM I'll remind you to call Sam.");
  assert.strictEqual(I.reminderSpeech({ at: local(5, 9), text: 'pay rent' }, NOW), "Okay, tomorrow at 9:00 AM I'll remind you to pay rent.");
  assert.strictEqual(I.reminderSpeech({ at: NOW + 600_000, text: 'timer', timer: true }, NOW), 'Okay, timer set for 10 minutes.');
  assert.strictEqual(I.reminderSpeech({ at: NOW + 5_400_000, text: 'timer', timer: true }, NOW), 'Okay, timer set for 1 hour 30 minutes.');
  assert.strictEqual(I.reminderLine({ text: 'call Sam' }, false), 'Reminder: call Sam.');
  assert.strictEqual(I.reminderLine({ text: 'call Sam' }, true), 'Reminder, missed earlier: call Sam.');
  assert.strictEqual(I.reminderLine({ text: 'timer', timer: true }, false), 'Your timer is done.');
});

test('clipboardIntent, summarizeIntent, replyIntent', () => {
  for (const t of ['clean up what I copied', 'Clean up what I copied as a markdown table.', "fix the text in my clipboard", "turn what I've copied into bullet points"]) assert.strictEqual(I.clipboardIntent(t), true, t);
  for (const t of ['copy this for me', 'what is this', 'summarize this page']) assert.strictEqual(I.clipboardIntent(t), false, t);
  for (const t of ['summarize this', "Summarise what's on screen", 'sum this up', "what's this article about?", 'give me the gist', 'tl;dr']) assert.strictEqual(I.summarizeIntent(t), true, t);
  for (const t of ['summarize what I copied', 'what is this button']) assert.strictEqual(I.summarizeIntent(t), false, t);
  for (const t of ["draft a reply saying I'll be there", 'write a response to this email', 'reply to him that the meeting moved', 'Reply saying thanks', 'compose an email to Dana']) assert.strictEqual(I.replyIntent(t), true, t);
  for (const t of ['what does this email say', 'click reply', 'send it']) assert.strictEqual(I.replyIntent(t), false, t);
});

test('recallIntent: yesterday, last week, a weekday', () => {
  const q = t => I.recallIntent(t, NOW);
  assert.deepStrictEqual(q('What was I doing yesterday?'), { fromDate: '2026-11-03', toDate: '2026-11-03', label: 'yesterday' });
  assert.deepStrictEqual(q('what did I work on last week'), { fromDate: '2026-10-28', toDate: '2026-11-03', label: 'last week' });
  assert.deepStrictEqual(q('what was I up to on Monday'), { fromDate: '2026-11-02', toDate: '2026-11-02', label: 'on Monday' });
  assert.deepStrictEqual(q('what did I do on Wednesday'), { fromDate: '2026-10-28', toDate: '2026-10-28', label: 'on Wednesday' }); // today is Wednesday: last week's
  assert.deepStrictEqual(q('remind me what I did yesterday'), { fromDate: '2026-11-03', toDate: '2026-11-03', label: 'yesterday' });
  assert.deepStrictEqual(q('what was I working on this morning'), { fromDate: '2026-11-04', toDate: '2026-11-04', label: 'today' });
  for (const t of ['what was I doing', 'what is this yesterday thing', 'what happened yesterday in the news', 'I was doing fine yesterday']) assert.strictEqual(q(t), null, t);
});

test('durationMs', () => {
  assert.strictEqual(I.durationMs('2 hours and 15 minutes'), 8_100_000);
  assert.strictEqual(I.durationMs('1.5 hours'), 5_400_000);
  assert.strictEqual(I.durationMs('an hour and a half'), 5_400_000);
  assert.strictEqual(I.durationMs('a couple of minutes'), 120_000);
});

test('drawing commands: replay, keep, clear, next as whole short phrases', () => {
  const yes = {
    replayIntent: ['Show me again.', 'again', 'Replay that', 'draw it again please', 'One more time!', 'Say that again?', 'okay, show me that again', 'Buddy, replay that.', 'can you show me again'],
    keepIntent: ['Keep it.', 'keep that', 'Keep those please', 'pin it', 'Leave it there.', 'okay keep it', 'hey buddy, pin it'],
    clearIntent: ['Clear it.', 'clear the drawings', 'Never mind.', "That's enough", 'thats enough', 'okay clear it', 'nevermind'],
    nextIntent: ['Next.', 'okay next', "What's next?", 'whats next', 'next please', 'so, next'],
  };
  const no = {
    replayIntent: ['show me the settings again', 'again and again it fails', 'what does replay do', 'say that in Spanish', 'show me', 'one more thing'],
    keepIntent: ['keep it simple', 'keep that in mind', 'how do I pin it to the taskbar', 'leave it to me', 'keep going'],
    clearIntent: ['clear the cache', 'clear it up for me', 'is that clear', 'never mind the reminder', "that's enough for today, what time is it"],
    nextIntent: ['next to the button', 'what is next to the button', 'next week', "what's next on my calendar", 'go to the next page'],
  };
  for (const [fn, list] of Object.entries(yes)) for (const t of list) assert.strictEqual(I[fn](t), true, `${fn}: ${t}`);
  for (const [fn, list] of Object.entries(no)) for (const t of list) assert.strictEqual(I[fn](t), false, `${fn}: ${t}`);
  // each command is only itself
  assert.strictEqual(I.keepIntent('show me again'), false);
  assert.strictEqual(I.replayIntent('keep it'), false);
  assert.strictEqual(I.clearIntent('next'), false);
  assert.strictEqual(I.nextIntent(''), false);
});

test('drawingCommand: "again" only replays a drawing of the latest answer, "next" only moves on from kept drawings', () => {
  assert.strictEqual(I.drawingCommand('Say that again?', { replayable: true }), 'replay');
  assert.strictEqual(I.drawingCommand('Say that again?', { replayable: false }), null); // a question for the model
  assert.strictEqual(I.drawingCommand("What's next?"), null);
  assert.strictEqual(I.drawingCommand('next', { persistent: false }), null);
  assert.strictEqual(I.drawingCommand('next', { persistent: true }), 'next');
  assert.strictEqual(I.drawingCommand('next', { persistent: true, lesson: true }), null); // the lesson's own next
  assert.strictEqual(I.drawingCommand('clear it'), 'clear');
  assert.strictEqual(I.drawingCommand('clear it', { lesson: true }), null);
  assert.strictEqual(I.drawingCommand('keep it', { lesson: true }), 'keep');
  assert.strictEqual(I.drawingCommand('where is the save button'), null);
});

// ---------- Buddy learns you (SPEC §11.4) ----------
const { classifyReply } = require('../src/actions');

test('ruleIntent: a rule said outright, with its lead kept, here or everywhere', () => {
  const yes = ['from now on keep answers short', 'From now on, explain every shortcut.', 'next time ask before closing my tabs',
    'always explain shortcuts', 'Always use metric units', 'never use the ribbon in Word, use shortcuts', 'Never read the whole page out loud',
    'stop drawing so much', 'Stop explaining the basics to me', 'I prefer shorter answers', 'I like it when you draw arrows',
    'Hey Buddy, from now on talk a bit slower', "I'd prefer bullet points"];
  for (const t of yes) assert.ok(I.ruleIntent(t), t);
  assert.deepStrictEqual(I.ruleIntent('always explain shortcuts'), { text: 'Always explain shortcuts.', here: false });
  assert.deepStrictEqual(I.ruleIntent('Hey buddy, from now on keep it short.'), { text: 'From now on keep it short.', here: false });
  assert.deepStrictEqual(I.ruleIntent('never use the ribbon in Word, use shortcuts', 'Word'), { text: 'Never use the ribbon in Word, use shortcuts.', here: true });
  assert.strictEqual(I.ruleIntent('always use tabs in VS Code', 'VS Code').here, true);
  assert.strictEqual(I.ruleIntent('always use tabs', 'VS Code').here, false);
  assert.strictEqual(I.ruleIntent('never use the ribbon in Word', 'Excel').here, false);
  const no = ['never mind', 'nevermind', 'Never mind the reminder', 'next', 'next one', "what's next", 'next time', 'always', 'never',
    'always?', 'Do you always do that?', 'Next time, what should I click?', 'stop talking', 'stop doing that', 'stop', 'stop the timer',
    'remember that I prefer tea', 'how do I always show the ruler', 'where is the next button', 'I like this one'];
  for (const t of no) assert.strictEqual(I.ruleIntent(t), null, t);
  // review round 6: a request for right now is no rule, a softener doesn't make one; "stop …ing" needs a habit word
  for (const t of ['stop sharing my screen', 'stop talking please', 'stop talking for a second', 'stop doing that please', 'stop doing that now please', 'stop drawing on my screen'])
    assert.strictEqual(I.ruleIntent(t), null, t);
  assert.ok(I.ruleIntent('stop explaining the basics every time'));
  assert.deepStrictEqual(I.ruleIntent('from now on keep answers short please'), { text: 'From now on keep answers short.', here: false });
  // after Buddy asked something, "I prefer the shortcut" answers it; "from now on" still makes a rule
  for (const t of ['I prefer the shortcut', 'I prefer the old one', "I'd prefer the menu", 'I like it when it works']) assert.strictEqual(I.ruleIntent(t, '', { asked: true }), null, t);
  assert.ok(I.ruleIntent('from now on use shortcuts', '', { asked: true }));
});

test('correctionIntent: no/wrong/not that leads, the right text after them', () => {
  const right = t => I.correctionIntent(t)?.right;
  const yes = { no: '', 'No.': '', nope: '', nah: '', wrong: '', 'wrong one': '', "that's wrong": '', "that's not it": '', 'not that': '',
    'not that one': '', 'the other one': '', 'no, the other one': '', 'no, the blue one': 'the blue one', 'No I wanted the blue one': 'the blue one',
    'I meant the export button': 'the export button', "that's wrong, it's in the Insert tab": 'in the Insert tab',
    'not that, the one below it': 'the one below it', 'Hey buddy, no, the second one': 'the second one', "no, I wanted Export": 'Export' };
  for (const [t, r] of Object.entries(yes)) assert.strictEqual(right(t), r, t);
  const no = ['no worries', 'no problem', 'no thanks', 'No thank you', "nope, that's fine", "no that's it", 'no idea', 'no more drawings',
    'not now', 'not that bad', 'wrong button', 'no?', 'nothing', 'never mind', 'now open Chrome', 'know what I mean', 'next',
    'yes', 'okay do it', 'where is the save button', 'the other day I saw a menu', "no, I'm good"];
  for (const t of no) assert.strictEqual(I.correctionIntent(t), null, t);
  // review round 6: polite closings after no, and filler or new requests after "I meant / I mean / I wanted / I said"
  const closings = ['nope, that is all', 'no that is fine', 'no, that is it', "no, I'm all set", 'no all set', 'no, not right now', 'no, not yet',
    'no, later', 'no, just curious', 'no I was just asking', 'no, I got it', 'no I can do it myself', 'no, that works', 'no that helps',
    'no, perfect', 'no, sounds good', 'no you got it', 'no, that was right', 'no no that is right', 'no, never mind', 'no, next', 'no, cancel',
    'I meant to ask about Excel', 'I wanted to know how to save', 'I mean it works', 'I mean, how do I export', 'I said thanks'];
  for (const t of closings) assert.strictEqual(I.correctionIntent(t), null, t);
  assert.strictEqual(right('no no, the other one'), '');
  // after an answer that asked something ("Want me to open it?"), a bare no answers it; words after it still correct
  for (const t of ['no', 'No.', 'nope']) assert.strictEqual(I.correctionIntent(t, { asked: true }), null, t);
  assert.strictEqual(I.correctionIntent('no, the blue one', { asked: true }).right, 'the blue one');
  assert.strictEqual(I.correctionIntent("that's wrong", { asked: true }).right, '');
});

test('declineIntent: a polite no to an offered action is not a correction (review round 6)', () => {
  for (const t of ['no thanks', 'no worries', 'not now', 'not yet', 'never mind', 'hold on', 'wait', 'maybe later', 'no, I am good', 'nope, I can do it'])
    assert.strictEqual(I.declineIntent(t), true, t);
  for (const t of ['no', 'no, the Save As one', 'wrong one', 'click Export instead', '']) assert.strictEqual(I.declineIntent(t), false, t);
});

test('learning intents leave the local commands and approval replies alone', () => {
  assert.strictEqual(I.drawingCommand('never mind'), 'clear'); // it stays CLEAR (drawing commands run first)
  assert.strictEqual(I.drawingCommand('next', { persistent: true }), 'next');
  for (const t of ['never mind', 'next', "that's enough"]) { assert.strictEqual(I.ruleIntent(t), null, t); assert.strictEqual(I.correctionIntent(t), null, t); }
  // while an action waits, classifyReply decides first: a yes approves, a no rejects (its words after the lead are still read)
  assert.strictEqual(classifyReply('yes'), 'approve'); assert.strictEqual(I.correctionIntent('yes'), null);
  assert.strictEqual(classifyReply('no, the blue one'), 'reject'); assert.strictEqual(I.correctionIntent('no, the blue one').right, 'the blue one');
});

test('reaskIntent: a question like the previous one within 120 s', () => {
  const prev = { text: 'how do I save this as a pdf', at: NOW };
  assert.strictEqual(I.reaskIntent('how do I save this as a PDF?', prev, NOW + 30_000), true);
  assert.strictEqual(I.reaskIntent('how can I save this as pdf', prev, NOW + 119_000), true);
  // review round 6: only a question re-asks, and never after an action ran
  for (const t of ['scroll down', 'zoom in', 'make it bigger', 'next slide', 'undo that', 'open chrome', 'read me the next paragraph', 'save this as pdf'])
    assert.strictEqual(I.reaskIntent(t, { text: t, at: NOW }, NOW + 10_000), false, t);
  assert.strictEqual(I.reaskIntent('how do I save this as a pdf', { ...prev, did: 'click Save' }, NOW + 10_000), false);
  assert.strictEqual(I.reaskIntent('how do I save this as a pdf', prev, NOW + 121_000), false); // too late
  assert.strictEqual(I.reaskIntent('how do I print this', prev, NOW + 10_000), false);
  assert.strictEqual(I.reaskIntent('how do I save this as a pdf', null, NOW), false);
});
