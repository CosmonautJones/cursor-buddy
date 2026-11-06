// Real run of Buddy's Codex download (no npm): fetches the official package into a scratch folder,
// checks the sha512, unpacks it and runs `codex.exe --version`. Usage: node scripts/codex-setup-probe.mjs [folder]
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const require = createRequire(import.meta.url);
const { installCodex, localCodex } = require('../src/codex-setup.js');

const root = process.argv[2] || mkdtempSync(join(tmpdir(), 'buddy-codex-'));
const t0 = Date.now();
let last = '';
const r = await installCodex({ root, log: console.log, onProgress: p => { if (p !== last) { last = p; process.stdout.write(`\r${p}      `); } } });
console.log(`\ninstalled ${r.version} in ${((Date.now() - t0) / 1000).toFixed(1)} s at ${r.exe} (${(statSync(r.exe).size / 1e6).toFixed(0)} MB exe)`);
const found = localCodex(root);
const version = execFileSync(found, ['--version'], { encoding: 'utf8' }).trim();
console.log(`localCodex -> ${found}\n${version}`);
console.log(found === r.exe && version.includes(r.version) ? 'PASS' : 'FAIL');
