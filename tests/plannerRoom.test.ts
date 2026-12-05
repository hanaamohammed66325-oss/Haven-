import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

process.env.NEXT_PUBLIC_CLOUDFLARE_API_URL = 'http://127.0.0.1:8787';
const planner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const mock = { auth: { getSession: async () => ({ data: { session: { user: { id: 'u' }, access_token: 'fake' } }, error: null }) } };
(globalThis as unknown as { plannerRoomSdkMock: unknown }).plannerRoomSdkMock = mock;
const hook = registerHooks({
  load(url, context, next) {
    if (url.endsWith('/src/lib/supabase.ts')) return { format: 'module', shortCircuit: true,
      source: 'export const supabase = globalThis.plannerRoomSdkMock;' };
    return next(url, context);
  },
});
class FakeSocket extends EventTarget {
  readyState = 1;
  sent: string[] = [];
  readonly url: URL;
  constructor(url: URL) { super(); this.url = url; queueMicrotask(() => this.dispatchEvent(new Event('open'))); }
  send(value: string) { this.sent.push(value); }
  close() { this.readyState = 3; this.dispatchEvent(new Event('close')); }
  deliver(value: string) { this.dispatchEvent(new MessageEvent('message', { data: value })); }
}
const sockets: FakeSocket[] = [];
(globalThis as unknown as { WebSocket: unknown }).WebSocket = class extends FakeSocket {
  constructor(url: URL) { super(url); sockets.push(this); }
};
let status = 200;
let tickets = 0;
let body = '';
(globalThis as unknown as { fetch: unknown }).fetch = async (_url: string, init: RequestInit) => {
  tickets++; body = String(init.body);
  if (status !== 200) return new Response('{}', { status });
  return new Response(JSON.stringify({ ticket: 'short-ticket' }), { status: 200 });
};
// The page's visibility: tests switch it with show()/hide().
const page = Object.assign(new EventTarget(), { visibilityState: 'visible' as 'visible' | 'hidden' });
(globalThis as unknown as { document: unknown }).document = page;
const setVisible = (visible: boolean) => { page.visibilityState = visible ? 'visible' : 'hidden'; page.dispatchEvent(new Event('visibilitychange')); };
const { openPlannerRoom } = await import('../src/lib/plannerRoom');
hook.deregister();
const flush = () => new Promise((r) => setImmediate(r));

test('connects for the requested planner, signals changes and hears others', async () => {
  sockets.length = 0; status = 200; tickets = 0;
  let heard = 0;
  const states: boolean[] = [];
  const room = openPlannerRoom(planner, () => { heard++; }, (s) => states.push(s));
  await flush(); await flush();
  assert.equal(JSON.parse(body).planner, planner);
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0].url.protocol, 'ws:');
  assert.equal(sockets[0].url.pathname, '/planner/room');
  assert.equal(room.connected(), true);
  assert.deepEqual(states, [true]);
  assert.equal(heard, 1, 'catches up once on connect');
  room.notifyChanged();
  assert.deepEqual(sockets[0].sent, [JSON.stringify({ type: 'changed' })]);
  sockets[0].deliver(JSON.stringify({ type: 'changed' }));
  sockets[0].deliver('pong');
  sockets[0].deliver('not json');
  assert.equal(heard, 2);
  room.close();
  assert.equal(room.connected(), true, 'close does not report a status change after the caller left');
  room.notifyChanged(); // after close: nothing is sent
  assert.equal(sockets[0].sent.length, 1);
});

test('saves close together share one "changed", and the last one always goes out', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  sockets.length = 0; status = 200;
  const room = openPlannerRoom(planner, () => {}, () => {});
  await flush(); await flush();
  const changed = () => sockets[0].sent.filter((value) => value.includes('"changed"'));
  room.notifyChanged('week:1');
  room.notifyChanged('week:2');
  room.notifyChanged('week:3');
  assert.deepEqual(changed(), [JSON.stringify({ type: 'changed', target: 'week:1' })], 'the first goes out at once');
  t.mock.timers.tick(249);
  assert.equal(changed().length, 1, 'the room limit is 10 a second');
  t.mock.timers.tick(1);
  assert.deepEqual(changed().at(-1), JSON.stringify({ type: 'changed', target: 'week:3' }), 'the latest follows');
  t.mock.timers.tick(10_000);
  assert.equal(changed().length, 2);
  room.close();
});

test('a Worker without planner rooms (404), rooms off (503) or not a member (403) is not retried', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const code of [404, 503, 403]) {
    sockets.length = 0; status = code; tickets = 0;
    const room = openPlannerRoom(planner, () => {}, () => {});
    await flush(); await flush();
    t.mock.timers.tick(200_000); await flush();
    assert.equal(tickets, 1, `status ${code}`);
    assert.equal(sockets.length, 0);
    room.close();
  }
});

test('other failures retry a few times, then stop', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  sockets.length = 0; status = 500; tickets = 0;
  const room = openPlannerRoom(planner, () => {}, () => {});
  for (let i = 0; i < 20; i++) { await flush(); t.mock.timers.tick(61_000); await flush(); }
  assert.equal(tickets, 5, 'first try + four retries');
  // Seeing the page again gives the room another chance (e.g. the next day).
  status = 200;
  setVisible(false); setVisible(true);
  await flush(); await flush();
  assert.equal(tickets, 6);
  assert.equal(sockets.length, 1);
  room.close();
});

test('the ticket is renewed every 2.5 minutes, not more often', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  sockets.length = 0; status = 200; tickets = 0;
  const room = openPlannerRoom(planner, () => {}, () => {});
  await flush(); await flush();
  assert.equal(tickets, 1);
  t.mock.timers.tick(149_000); await flush();
  assert.equal(tickets, 1);
  t.mock.timers.tick(1_000); await flush(); await flush();
  assert.equal(tickets, 2);
  assert.ok(sockets[0].sent.some((value) => value.includes('"reauthorize"')));
  room.close();
});

test('a page out of sight for a minute leaves the room and rejoins when seen again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  sockets.length = 0; status = 200; tickets = 0;
  let heard = 0;
  const states: boolean[] = [];
  const room = openPlannerRoom(planner, () => { heard++; }, (s) => states.push(s));
  await flush(); await flush();
  // A short look away keeps the room.
  setVisible(false);
  t.mock.timers.tick(59_000); await flush();
  setVisible(true);
  t.mock.timers.tick(60_000); await flush();
  assert.equal(sockets[0].readyState, 1, 'still connected after a short absence');
  // A minute out of sight: the page leaves and stops renewing.
  setVisible(false);
  t.mock.timers.tick(60_000); await flush();
  assert.equal(sockets[0].readyState, 3);
  assert.equal(room.connected(), false);
  const before = tickets;
  t.mock.timers.tick(3_600_000); await flush();
  assert.equal(tickets, before, 'no requests while out of sight');
  assert.equal(sockets.length, 1, 'no reconnects while out of sight');
  // Seen again: rejoins and catches up.
  setVisible(true);
  await flush(); await flush();
  assert.equal(sockets.length, 2);
  assert.equal(room.connected(), true);
  assert.equal(heard, 2, 'catches up on rejoining');
  assert.deepEqual(states, [true, false, true]);
  room.close();
});

test('a page opened out of sight leaves after a minute too', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  sockets.length = 0; status = 200;
  setVisible(false);
  const room = openPlannerRoom(planner, () => {}, () => {});
  await flush(); await flush();
  t.mock.timers.tick(60_000); await flush();
  assert.equal(sockets[0].readyState, 3);
  setVisible(true);
  await flush(); await flush();
  assert.equal(sockets.length, 2);
  room.close();
  setVisible(false); setVisible(true); await flush();
  assert.equal(sockets.length, 2, 'a closed room ignores the page coming back into view');
});
