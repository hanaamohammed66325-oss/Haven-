// Isolated browser checks must exercise the current shared working tree.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function inventory(root, directory = 'src') {
  const files = {};
  const walk = relative => {
    for (const entry of fs.readdirSync(path.join(root, relative), { withFileTypes: true })) {
      const name = `${relative}/${entry.name}`;
      assert.ok(!entry.isSymbolicLink(), `Review symbolic source: ${name}`);
      assert.ok(!entry.name.startsWith('.env'), 'Environment files do not belong in a source snapshot');
      if (entry.isDirectory()) walk(name);
      else if (entry.isFile()) files[name] = hash(path.join(root, name));
    }
  };
  walk(directory); return files;
}
function verifySourceSnapshot(file = process.env.HAVEN_NOTES_SOURCE_MANIFEST, root = process.cwd()) {
  const active = path.join(root, 'tmp/haven-local-production/current.json');
  if (!file && fs.existsSync(active)) file = path.join(root, JSON.parse(fs.readFileSync(active, 'utf8')).receipt);
  if (!file) return;
  const receipt = JSON.parse(fs.readFileSync(file, 'utf8'));
  const fixture = path.resolve(root, receipt.fixture);
  assert.ok(fixture.startsWith(path.resolve(root, 'tmp') + path.sep), 'Fixture must stay inside the local test directory');
  const current = inventory(root), copied = inventory(fixture);
  assert.deepEqual(current, receipt.sources, 'Source changed after the isolated build; rebuild before testing');
  const expected = { ...receipt.sources };
  for (const name of Object.keys(receipt.excluded ?? {})) delete expected[name];
  for (const [source, target] of Object.entries(receipt.relocated ?? {})) {
    const isSourcePath = name => name.startsWith('src/') && !name.split('/').includes('..') && !name.includes('\\');
    assert.ok(isSourcePath(source) && isSourcePath(target), 'Only source files may be relocated');
    assert.ok(expected[source] && !expected[target], `Invalid source relocation: ${source} -> ${target}`);
    expected[target] = expected[source];
    delete expected[source];
  }
  for (const [name, override] of Object.entries(receipt.overrides ?? {})) {
    assert.equal(override.baseHash, receipt.sources[name], `Private override must match current source: ${name}`);
    assert.ok(override.reason && override.builtHash, `Undocumented private override: ${name}`);
    expected[name] = override.builtHash;
  }
  assert.deepEqual(copied, expected, 'Isolated source omits or replaces current work, including other agents changes');
  const output = receipt.output ?? '.next-ink-check';
  assert.ok(/^[\w.-]+$/.test(output) && output !== '.' && output !== '..');
  for (const [name, expectedHash] of Object.entries(receipt.artifacts)) {
    assert.ok((name.startsWith(`${output}/_next/static/`) || name === `${output}/sw.js`) && !name.split('/').includes('..'));
    assert.equal(hash(path.join(fixture, name)), expectedHash, `Built asset changed: ${name}`);
  }
  return { sources: Object.keys(current).length, artifacts: Object.keys(receipt.artifacts).length };
}
function verifySourceForUrl(url) {
  const target = new URL(url);
  if (!(['127.0.0.1', 'localhost'].includes(target.hostname) && target.port === '3010')) {
    assert.ok(process.env.HAVEN_NOTES_SOURCE_MANIFEST, 'An isolated browser URL requires HAVEN_NOTES_SOURCE_MANIFEST; do not test an unidentified snapshot');
  }
  return verifySourceSnapshot();
}
module.exports = { inventory, verifySourceSnapshot, verifySourceForUrl };
