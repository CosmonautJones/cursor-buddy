const test = require('node:test');
const assert = require('node:assert');
const zlib = require('node:zlib');
const { zip, crc32 } = require('../src/zip');

test('crc32 matches known values', () => {
  assert.strictEqual(crc32(Buffer.from('')), 0);
  assert.strictEqual(crc32(Buffer.from('123456789')), 0xCBF43926);
  if (zlib.crc32) assert.strictEqual(crc32(Buffer.from('hello zip')), zlib.crc32('hello zip'));
});

// Walks the central directory and reads each stored entry back through its local header.
function unzip(buf) {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4B, 0x05, 0x06]));
  const count = buf.readUInt16LE(end + 10), cdOffset = buf.readUInt32LE(end + 16);
  const out = {};
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    assert.strictEqual(buf.readUInt32LE(p), 0x02014B50);
    const crc = buf.readUInt32LE(p + 16), size = buf.readUInt32LE(p + 20), nameLen = buf.readUInt16LE(p + 28), local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    assert.strictEqual(buf.readUInt32LE(local), 0x04034B50);
    assert.strictEqual(buf.readUInt16LE(local + 8), 0); // stored
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(start, start + size);
    assert.strictEqual(crc32(data), crc, name);
    out[name] = data.toString('utf8');
    p += 46 + nameLen;
  }
  return out;
}

test('zip stores entries that read back byte for byte', () => {
  const buf = zip([{ name: 'buddy.log', data: 'line one\nline two\n' }, { name: 'events\\events-2026-11-04.jsonl', data: Buffer.from('{"t":1}\n') }, { name: 'empty.txt', data: '' }]);
  assert.deepStrictEqual(unzip(buf), { 'buddy.log': 'line one\nline two\n', 'events/events-2026-11-04.jsonl': '{"t":1}\n', 'empty.txt': '' });
  assert.strictEqual(zip([]).length, 22);
});
