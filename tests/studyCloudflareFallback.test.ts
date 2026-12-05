import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

process.env.NEXT_PUBLIC_CLOUDFLARE_API_URL = 'http://127.0.0.1:8787';
let attempts = 0;
let opened = 0;
let closed = 0;
const mock = {
  realtime: { setAuth: async () => {} },
  channel() {
    opened++;
    const value = {
      on: () => value,
      subscribe: (callback: (status: string) => void) => { callback('SUBSCRIBED'); return value; },
      track: async () => {},
      presenceState: () => ({}),
    };
    return value;
  },
  removeChannel: async () => { closed++; },
};
(globalThis as unknown as { studyCloudflareSdkMock: unknown; studyCloudflareAttempt: () => void }).studyCloudflareSdkMock = mock;
(globalThis as unknown as { studyCloudflareAttempt: () => void }).studyCloudflareAttempt = () => { attempts++; };
const hook = registerHooks({
  load(url, context, next) {
    if (url.endsWith('/src/lib/supabase.ts')) return { format: 'module', shortCircuit: true,
      source: 'export const supabase = globalThis.studyCloudflareSdkMock;' };
    if (url.endsWith('/src/lib/study/cloudflareChannel.ts')) return { format: 'module', shortCircuit: true,
      source: 'export async function openCloudflareChannel() { globalThis.studyCloudflareAttempt(); throw Error("offline"); }' };
    if (url.endsWith('/src/lib/study/pokeChannel.ts')) return { format: 'module', shortCircuit: true,
      source: 'export function openPokeChannel() { return {send: async () => false, close: async () => {}}; }' };
    return next(url, context);
  },
});
const { studyTransport } = await import('../src/lib/study/client');
hook.deregister();

test('Cloudflare ticket failure opens the existing Realtime channel and can close cleanly', async () => {
  const topic = 'study:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa:1';
  const statuses: string[] = [];
  const channel = await studyTransport.openChannel(topic, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', {
    onChanged() {}, onPoke() {}, onPresence() {}, onStatus(status) { statuses.push(status); },
  }, 'cloudflare');
  assert.equal(attempts, 1);
  assert.equal(opened, 1);
  assert.deepEqual(statuses, ['subscribed']);
  await channel.close();
  assert.equal(closed, 1);
});
