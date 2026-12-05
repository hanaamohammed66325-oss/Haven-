import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

process.env.NEXT_PUBLIC_CLOUDFLARE_API_URL = 'http://127.0.0.1:8787';
const uid = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const group = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
let epoch = 1;
let requestedGroup = '';
const mock = { auth: { getSession: async () => ({ data: { session: { user: { id: uid }, access_token: 'fake' } }, error: null }) } };
(globalThis as unknown as { studyCloudflareSdkMock: unknown }).studyCloudflareSdkMock = mock;
const hook = registerHooks({
  load(url, context, next) {
    if (url.endsWith('/src/lib/supabase.ts')) return { format: 'module', shortCircuit: true,
      source: 'export const supabase = globalThis.studyCloudflareSdkMock;' };
    return next(url, context);
  },
});
class FakeSocket extends EventTarget {
  static OPEN = 1;
  readyState = 1;
  sent: string[] = [];
  readonly url: URL;
  constructor(url: URL) { super(); this.url = url; queueMicrotask(() => this.dispatchEvent(new Event('open'))); }
  send(value: string) { this.sent.push(value); }
  close() { this.readyState = 3; this.dispatchEvent(new Event('close')); }
  deliver(value: unknown) { this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(value) })); }
}
let socket: FakeSocket;
(globalThis as unknown as { WebSocket: unknown }).WebSocket = class extends FakeSocket {
  constructor(url: URL) { super(url); socket = this; }
};
(globalThis as unknown as { fetch: unknown }).fetch = async (_url: string, init: RequestInit) => {
  requestedGroup = JSON.parse(String(init.body)).group;
  return new Response(JSON.stringify({ ticket: 'short-ticket', epoch }), { status: 200 });
};
const { openCloudflareChannel } = await import('../src/lib/study/cloudflareChannel');
hook.deregister();

test('room ticket stays bound to the requested group and epoch', async () => {
  const seen: string[] = [];
  const channel = await openCloudflareChannel(`study:${group}:1`, uid, {
    onChanged(version) { seen.push(`changed:${version}`); },
    onPoke(target, tap) { seen.push(`poke:${target}:${tap}`); },
    onPresence() { seen.push('presence'); },
    onStatus(status) { seen.push(status); },
  });
  await Promise.resolve();
  assert.equal(requestedGroup, group);
  assert.equal(socket.url.searchParams.get('ticket'), 'short-ticket');
  socket.deliver({ type: 'changed', version: 7 });
  socket.deliver({ type: 'presence', presence: {} });
  assert.deepEqual(seen, ['subscribed', 'changed:7', 'presence']);
  const target = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const tap = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const acknowledged = channel.sendPoke!(target, tap, [target]);
  assert.equal(JSON.parse(socket.sent.at(-1)!).tap, tap);
  socket.deliver({ type: 'poke_ack', tap });
  assert.equal(await acknowledged, true);
  await channel.close();
  epoch = 2;
  await assert.rejects(openCloudflareChannel(`study:${group}:1`, uid, {
    onChanged() {}, onPoke() {}, onPresence() {}, onStatus() {},
  }), /room_epoch_changed/);
});

test('unexpected socket close fails an unacknowledged tap and asks the session to reconnect', async () => {
  epoch = 1;
  const statuses: string[] = [];
  const channel = await openCloudflareChannel(`study:${group}:1`, uid, {
    onChanged() {}, onPoke() {}, onPresence() {}, onStatus(status) { statuses.push(status); },
  });
  await Promise.resolve();
  const pending = channel.sendPoke!('cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    'dddddddd-dddd-4ddd-8ddd-dddddddddddd', []);
  socket.close();
  assert.equal(await pending, false);
  assert.deepEqual(statuses, ['subscribed', 'closed']);
});

test('revocation closes the client even if the server close event is delayed', async () => {
  const statuses: string[] = [];
  const channel = await openCloudflareChannel(`study:${group}:1`, uid, {
    onChanged() {}, onPoke() {}, onPresence() {}, onStatus(status) { statuses.push(status); },
  });
  await Promise.resolve();
  socket.deliver({ type: 'revoked' });
  assert.equal(socket.readyState, 3);
  assert.deepEqual(statuses, ['subscribed', 'closed']);
  await channel.close();
});

test('a stalled WebSocket handshake closes after eight seconds and asks for fallback', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const original = globalThis.WebSocket;
  class PendingSocket extends EventTarget {
    static OPEN = 1;
    readyState = 0;
    close() { this.readyState = 3; }
  }
  (globalThis as any).WebSocket = PendingSocket;
  const statuses: string[] = [];
  try {
    const channel = await openCloudflareChannel(`study:${group}:1`, uid, {
      onChanged() {}, onPoke() {}, onPresence() {}, onStatus(value) { statuses.push(value); },
    });
    t.mock.timers.tick(8000);
    assert.deepEqual(statuses, ['closed']);
    await channel.close();
  } finally { globalThis.WebSocket = original; }
});

test('an open socket renews authorization and closes if renewal is not acknowledged', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const statuses: string[] = [];
  const channel = await openCloudflareChannel(`study:${group}:1`, uid, {
    onChanged() {}, onPoke() {}, onPresence() {}, onStatus(value) { statuses.push(value); },
  });
  await Promise.resolve();
  t.mock.timers.tick(30_000);
  // Flush the auth, fetch and response.json continuations.
  for (let i = 0; i < 20; i++) await Promise.resolve();
  assert.equal(JSON.parse(socket.sent.at(-1)!).type, 'reauthorize');
  t.mock.timers.tick(8000);
  assert.equal(socket.readyState, 3);
  assert.deepEqual(statuses, ['subscribed', 'closed']);
  await channel.close();
});
