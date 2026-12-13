const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { installCodex, localCodex, exeIn } = require('../src/codex-setup');
const { findCodex } = require('../src/codex');

const BODY = Buffer.from('pretend tarball');
const INTEGRITY = `sha512-${createHash('sha512').update(BODY).digest('base64')}`;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'buddy-cs-'));

function fakeFetch({ integrity = INTEGRITY, version = '1.2.3' } = {}) {
  const urls = [];
  const fetch = async url => {
    urls.push(url);
    if (url.endsWith('/latest')) return { ok: true, json: async () => ({ version }) };
    if (url.endsWith(`/${version}-win32-x64`)) return { ok: true, json: async () => ({ dist: { tarball: 'https://example/t.tgz', integrity } }) };
    if (url === 'https://example/t.tgz') return { ok: true, headers: { get: () => String(BODY.length) }, body: [BODY.subarray(0, 5), BODY.subarray(5)] };
    return { ok: false, status: 404 };
  };
  return { fetch, urls };
}
// Stands in for tar: lays out npm's package folder with a codex.exe.
const fakeExtract = async (_file, dest) => { const exe = exeIn(dest, 'x64'); fs.mkdirSync(path.dirname(exe), { recursive: true }); fs.writeFileSync(exe, 'exe'); };

test('installCodex: downloads the platform package, checks the hash, unpacks and records it', async () => {
  const root = tmp(), { fetch, urls } = fakeFetch(), seen = [];
  fs.mkdirSync(path.join(root, '0.9.0')); // an older copy is removed
  const r = await installCodex({ root, arch: 'x64', fetch, extract: fakeExtract, onProgress: p => seen.push(p) });
  assert.strictEqual(r.version, '1.2.3');
  assert.strictEqual(r.exe, exeIn(path.join(root, '1.2.3'), 'x64'));
  assert.deepStrictEqual(urls.slice(0, 2), ['https://registry.npmjs.org/@openai/codex/latest', 'https://registry.npmjs.org/@openai/codex/1.2.3-win32-x64']);
  assert.strictEqual(localCodex(root, 'x64'), r.exe);
  assert.deepStrictEqual(fs.readdirSync(root).sort(), ['1.2.3', 'current.json']);
  assert.ok(seen.includes('unpacking') && seen.at(-1) === 'done');
});

test('installCodex: a checksum mismatch installs nothing', async () => {
  const root = tmp(), { fetch } = fakeFetch({ integrity: `sha512-${Buffer.from('other').toString('base64')}` });
  await assert.rejects(installCodex({ root, arch: 'x64', fetch, extract: fakeExtract }), /checksum/);
  assert.strictEqual(localCodex(root, 'x64'), null);
  assert.deepStrictEqual(fs.readdirSync(root), []);
});

test('installCodex: a package without codex.exe is rejected and cleaned up', async () => {
  const root = tmp(), { fetch } = fakeFetch();
  await assert.rejects(installCodex({ root, arch: 'x64', fetch, extract: async () => {} }), /missing/);
  assert.deepStrictEqual(fs.readdirSync(root), []);
});

test('findCodex: falls back to the copy Buddy downloaded', { skip: process.arch !== 'x64' && 'the fake package is x64' }, async () => {
  const local = tmp(), root = path.join(local, 'cursor-buddy', 'codex');
  const r = await installCodex({ root, arch: 'x64', fetch: fakeFetch().fetch, extract: fakeExtract });
  assert.strictEqual(findCodex({ PATH: '', LOCALAPPDATA: local }), r.exe);
  assert.throws(() => findCodex({ PATH: '', LOCALAPPDATA: tmp() }), { code: 'NOT_INSTALLED' });
});


test('installCodex: cleans up drain/error listeners across many chunks without MaxListenersExceededWarning', async () => {
  const chunks = Array.from({ length: 40 }, () => Buffer.alloc(65536, 0x61));
  const full = Buffer.concat(chunks);
  const integrity = `sha512-${createHash('sha512').update(full).digest('base64')}`;
  let warned = false;
  const onWarn = w => { if (w?.name === 'MaxListenersExceededWarning') warned = true; };
  process.on('warning', onWarn);
  try {
    const fetch = async url => {
      if (url.endsWith('/latest')) return { ok: true, json: async () => ({ version: '1.2.4' }) };
      if (url.endsWith('/1.2.4-win32-x64')) return { ok: true, json: async () => ({ dist: { tarball: 'https://example/big.tgz', integrity } }) };
      if (url === 'https://example/big.tgz') return { ok: true, headers: { get: () => String(full.length) }, body: chunks };
      return { ok: false, status: 404 };
    };
    const root = tmp();
    const r = await installCodex({ root, arch: 'x64', fetch, extract: fakeExtract });
    assert.strictEqual(r.version, '1.2.4');
    assert.strictEqual(warned, false, 'should not emit MaxListenersExceededWarning');
  } finally {
    process.off('warning', onWarn);
  }
});
