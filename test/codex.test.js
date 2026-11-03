const test = require('node:test');
const assert = require('node:assert');
const { findCodex, backoffMs } = require('../src/codex');

test('backoffMs: 1, 2, 4, 8, 16 s then capped at 30 s', () => {
  assert.deepStrictEqual([0, 1, 2, 3, 4, 5, 6, 20].map(backoffMs), [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
});

test('findCodex: a missing BUDDY_CODEX_EXE is NOT_INSTALLED', () => {
  assert.throws(() => findCodex({ PATH: '', BUDDY_CODEX_EXE: 'C:\nope.exe' }), { code: 'NOT_INSTALLED' });
});

test('findCodex: nothing on PATH is NOT_INSTALLED', () => {
  assert.throws(() => findCodex({ PATH: '' }), { code: 'NOT_INSTALLED' });
});

test('findCodex: an existing BUDDY_CODEX_EXE wins', () => {
  assert.strictEqual(findCodex({ PATH: '', BUDDY_CODEX_EXE: process.execPath }), process.execPath);
});
