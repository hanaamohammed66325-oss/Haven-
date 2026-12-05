// Inspect public configuration and Shared Notes' compiled account predicate offline.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
function inspectExports(factory, resolver) {
  const exports = {};
  resolver.d = (target, definitions) => {
    for (const [name, get] of Object.entries(definitions)) Object.defineProperty(target, name, { enumerable: true, get });
  };
  factory({ exports }, exports, resolver);
  return exports;
}
function verifyCompiledNotesConfiguration(output, { requireShared = false } = {}) {
  const endpoint = 'https://haven-edge.hanaamohammed66325.workers.dev';
  const directory = path.join(output, '_next/static/chunks');
  const files = fs.readdirSync(directory, { recursive: true }).filter(name => String(name).endsWith('.js'));
  const configurations = new Map(), sharedModules = new Map();
  for (const file of files) {
    const source = fs.readFileSync(path.join(directory, String(file)), 'utf8');
    if (!source.includes(endpoint) && !(requireShared && source.includes('shared_notebook_list'))) continue;
    const chunks = [], context = { self: { webpackChunk_N_E: { push: chunk => chunks.push(chunk) } } };
    vm.runInNewContext(source, context);
    for (const chunk of chunks) for (const [id, factory] of Object.entries(chunk[1])) {
      const body = factory.toString();
      if (requireShared && body.includes('shared_notebook_list') && body.includes('account:')) sharedModules.set(id, factory);
      if (!body.includes(endpoint) || body.length > 2000) continue;
      const exports = inspectExports(factory, () => { throw new Error('Configuration module must have no service dependencies'); });
      const values = Object.values(exports);
      if (values.includes(endpoint)) {
        assert.equal(values.length, 2, 'review changed configuration exports');
        assert.ok(values.includes(true), 'Notes sync must stay enabled in the full local app');
        configurations.set(id, exports);
      }
    }
  }
  assert.ok(configurations.size, 'Public Notes configuration module was not verified; do not activate this build.');
  const result = { syncEnabled: true, endpointConfigured: true, module: configurations.keys().next().value };
  if (requireShared) {
    assert.ok(sharedModules.size, 'Compiled Shared Notes account gate was not found');
    for (const factory of sharedModules.values()) {
      const exports = inspectExports(factory, id => configurations.get(String(id)) ?? {});
      const gate = Object.values(exports).find(value => typeof value === 'function' && value.toString().includes('account:'));
      assert.equal(typeof gate, 'function', 'Compiled Shared Notes account predicate was not exported');
      assert.equal(gate('account:00000000-0000-4000-8000-000000000001'), true, 'Shared Notes disappeared from the private account build');
      assert.equal(gate('notes-preview-v1'), false, 'The account gate must reject preview identifiers');
    }
    result.sharedNotesEnabled = true;
  }
  return result;
}
module.exports = { verifyCompiledNotesConfiguration };
if (require.main === module) console.log(JSON.stringify(verifyCompiledNotesConfiguration(process.argv[2], { requireShared: process.argv.includes('--require-shared') })));
