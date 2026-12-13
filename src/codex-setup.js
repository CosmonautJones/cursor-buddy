// Downloads the Codex CLI for this PC without Node or npm: the official @openai/codex Windows package
// (the one `npm i -g @openai/codex` would fetch), checked against npm's sha512 and unpacked with Windows' tar.
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const { join } = require('node:path');
const { execFile } = require('node:child_process');

const REGISTRY = 'https://registry.npmjs.org/@openai/codex';
const TARGETS = { x64: 'x86_64-pc-windows-msvc', arm64: 'aarch64-pc-windows-msvc' };

function codexRoot(env = process.env) { return env.LOCALAPPDATA ? join(env.LOCALAPPDATA, 'cursor-buddy', 'codex') : null; }

// codex.exe inside an unpacked package folder (npm's layout, kept whole so Codex finds its sandbox helpers).
function exeIn(dir, arch = process.arch) { return join(dir, 'package', 'vendor', TARGETS[arch] || TARGETS.x64, 'bin', 'codex.exe'); }

// The installed copy, or null.
function localCodex(root = codexRoot(), arch = process.arch) {
  if (!root) return null;
  try {
    const { version } = JSON.parse(fs.readFileSync(join(root, 'current.json'), 'utf8'));
    const exe = exeIn(join(root, String(version)), arch);
    return fs.existsSync(exe) ? exe : null;
  } catch { return null; }
}

function untar(file, dest) {
  const tar = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  return new Promise((resolve, reject) => execFile(tar, ['-xzf', file, '-C', dest], { windowsHide: true }, err => (err ? reject(err) : resolve())));
}

// onProgress('42%' | '120 MB' | 'unpacking' | 'done'). Resolves { version, exe }. fetch and untar are injectable for tests.
async function installCodex({ root = codexRoot(), arch = process.arch, fetch = globalThis.fetch, extract = untar, onProgress = () => {}, log = () => {} } = {}) {
  if (!root) throw new Error('LOCALAPPDATA is not set');
  if (!TARGETS[arch]) throw new Error(`no Codex build for ${arch}`);
  const json = async url => { const r = await fetch(url); if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`); return r.json(); };
  const { version } = await json(`${REGISTRY}/latest`);
  const meta = await json(`${REGISTRY}/${version}-win32-${arch}`);
  const [algo, want] = String(meta.dist?.integrity || '').split('-');
  if (algo !== 'sha512' || !want || !meta.dist?.tarball) throw new Error('npm gave no sha512 for the Codex package');
  log(`codex setup: downloading ${version} for ${arch}`);

  fs.mkdirSync(root, { recursive: true });
  const tgz = join(root, `${version}.tgz`), tmp = join(root, `${version}.part`), dir = join(root, version);
  const res = await fetch(meta.dist.tarball);
  if (!res.ok || !res.body) throw new Error(`download failed: HTTP ${res.status}`);
  const total = Number(res.headers.get('content-length')) || 0, hash = createHash('sha512'), out = fs.createWriteStream(tgz);
  let got = 0, shown = -1, writeError = null;
  out.on('error', err => { writeError = err; }); // disk full or a locked file: fail the install, never an uncaught error
  try {
    for await (const chunk of res.body) {
      if (writeError) throw writeError;
      hash.update(chunk); got += chunk.length;
      if (!out.write(chunk)) await new Promise(r => {
        const done = () => { out.off('drain', done); out.off('error', done); r(); };
        out.on('drain', done); out.on('error', done);
      });
      const step = total ? Math.min(99, Math.floor((got / total) * 100)) : Math.floor(got / 5e6); // % or every 5 MB
      if (step !== shown) { shown = step; onProgress(total ? `${step}%` : `${Math.round(got / 1e6)} MB`); }
    }
    if (!out.destroyed) await new Promise(r => out.end(r));
    if (writeError) throw writeError;
  } catch (err) { out.destroy(); fs.rmSync(tgz, { force: true }); throw err; } // no half download left behind
  if (hash.digest('base64') !== want) { fs.rmSync(tgz, { force: true }); throw new Error('the Codex download did not match npm\'s checksum'); }

  fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp);
  try {
    onProgress('unpacking');
    await extract(tgz, tmp);
    if (!fs.existsSync(exeIn(tmp, arch))) throw new Error('codex.exe is missing from the package');
    fs.rmSync(dir, { recursive: true, force: true });
    fs.renameSync(tmp, dir);
  } catch (err) { fs.rmSync(tmp, { recursive: true, force: true }); throw err; } finally { fs.rmSync(tgz, { force: true }); }
  fs.writeFileSync(join(root, 'current.json'), JSON.stringify({ version }));
  for (const name of fs.readdirSync(root)) { // older copies
    if (name !== version && name !== 'current.json') try { fs.rmSync(join(root, name), { recursive: true, force: true }); } catch {}
  }
  onProgress('done');
  log(`codex setup: ${version} ready`);
  return { version, exe: exeIn(dir, arch) };
}

module.exports = { TARGETS, codexRoot, localCodex, installCodex, exeIn };
