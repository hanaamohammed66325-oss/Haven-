import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

test('a cloud write queued behind an account reset cannot enter the new local generation', async () => {
  const source = readFileSync('src/lib/notes/storage.ts', 'utf8');
  const helper = source.slice(source.indexOf('async function writeScope'), source.indexOf('const DATABASE_NAME'))
    .replace('async function writeScope', 'export async function writeScope');
  let generation = 0;
  let enter!: () => void;
  const gate = new Promise<void>(resolve => { enter = resolve; });
  let writes = 0;
  const exports: any = {};
  vm.runInNewContext(ts.transpileModule(helper, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, {
    exports, withDeviceDataLock: async (work: () => Promise<unknown>) => { await gate; return work(); },
    assertLocalScopeGeneration: async () => {}, currentDataGeneration: () => generation,
  });
  const pending = exports.writeScope('account:11111111-1111-4111-8111-111111111111', async () => { writes++; }, 0);
  generation = 1;
  enter();
  await assert.rejects(pending, /account_generation_changed/);
  assert.equal(writes, 0);
});
