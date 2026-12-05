/**
 * Instant updates for a shared planner through the Cloudflare Worker's planner
 * room: a page says "changed" after it saved something, and the other members'
 * open pages hear it and fetch the planner again. The planner itself never
 * passes through the room. When the room is off or unreachable, nothing breaks:
 * the planner keeps checking the server on its own timer.
 */
import { CLOUDFLARE_API_URL } from "./cloudflareConfig";
import { supabase } from "./supabase";

const RENEW_MS = 150_000; // the ticket lives 5 min; the room drops a page that stops renewing
/** A page out of sight this long leaves the room, and rejoins when it is seen again. */
const HIDDEN_LEAVE_MS = 60_000;
const PING_MS = 25_000; // keeps the socket alive; answered by the room without waking it
/** Reconnect delays; after the last one the page stays on its timer until reopened. */
const RETRY_MS = [3_000, 10_000, 30_000, 60_000];
/** "changed" goes out at most this often; the room drops a page's signals beyond 10 a second. */
const CHANGED_GAP_MS = 250;

export interface PlannerRoom {
  /** true while connected: changes from others arrive at once */
  connected: () => boolean;
  /** tell the other members' pages that this page saved something */
  notifyChanged: (target?: string) => void;
  notifyEditing: (target: string) => void;
  close: () => void;
}

export interface PlannerEditorSignal {
  target: string;
  userId: string;
  username?: string;
}

export function plannerItemEditingTarget(note: { week: number; day?: number | null }, workspace: boolean): string {
  if (workspace) return "new";
  return note.day == null ? `week:${note.week}` : `day:${note.week}:${note.day}`;
}

async function ticket(plannerId: string): Promise<string> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw Error("signed_out");
  const answer = await fetch(`${CLOUDFLARE_API_URL}/planner/ticket`, {
    method: "POST",
    headers: { authorization: `Bearer ${session.access_token}`, "content-type": "application/json" },
    body: JSON.stringify({ planner: plannerId }),
    signal: AbortSignal.timeout(8000),
  });
  // 503: rooms are off; 404: a Worker without planner rooms; 403: not a member.
  if (!answer.ok) throw Error([503, 404, 403].includes(answer.status) ? "disabled" : "ticket_unavailable");
  const body = (await answer.json()) as { ticket?: unknown };
  if (typeof body.ticket !== "string") throw Error("ticket_unavailable");
  return body.ticket;
}

export function openPlannerRoom(plannerId: string, onChanged: () => void, onStatus: (connected: boolean) => void, onEditing?: (event: PlannerEditorSignal) => void): PlannerRoom {
  let socket: WebSocket | null = null;
  let open = false;
  let closed = false;
  let attempt = 0;
  let connecting = false;
  let away = false; // left the room while out of sight
  let hiddenTimer: ReturnType<typeof setTimeout> | null = null;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const later = (fn: () => void, ms: number) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); return t; };
  const clearTimers = () => { timers.forEach(clearTimeout); timers.clear(); };

  const setOpen = (value: boolean) => { if (open !== value) { open = value; onStatus(value); } };

  const retry = (permanent: boolean) => {
    setOpen(false);
    clearTimers();
    if (closed || away || permanent || attempt >= RETRY_MS.length) return;
    later(connect, RETRY_MS[attempt++]);
  };

  const connect = async () => {
    if (closed || away || connecting || socket || !CLOUDFLARE_API_URL) return;
    connecting = true;
    let first: string;
    try { first = await ticket(plannerId); }
    catch (e) { connecting = false; retry(e instanceof Error && (e.message === "disabled" || e.message === "signed_out")); return; }
    connecting = false;
    if (closed || away) return;
    const url = new URL(`${CLOUDFLARE_API_URL}/planner/room`);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("ticket", first);
    const ws = new WebSocket(url);
    socket = ws;
    const renew = async () => {
      try { const next = await ticket(plannerId); if (socket === ws && ws.readyState === 1) ws.send(JSON.stringify({ type: "reauthorize", ticket: next })); }
      catch { /* the room closes the socket when the ticket runs out; then it reconnects */ }
      if (socket === ws) later(renew, RENEW_MS);
    };
    const ping = () => { if (socket === ws && ws.readyState === 1) { ws.send("ping"); later(ping, PING_MS); } };
    ws.addEventListener("open", () => {
      if (closed) { ws.close(); return; }
      attempt = 0;
      setOpen(true);
      later(renew, RENEW_MS);
      later(ping, PING_MS);
      // Something may have changed while this page was not connected.
      onChanged();
    });
    ws.addEventListener("message", (event) => {
      if (typeof event.data !== "string" || event.data === "pong") return;
      try {
        const message = JSON.parse(event.data);
        if (message.type !== "changed" && message.type !== "editing") return;
        if (typeof message.userId === "string" && typeof message.target === "string") onEditing?.(message);
        if (message.type === "changed") onChanged();
      } catch { /* not ours */ }
    });
    ws.addEventListener("close", () => { if (socket === ws) { socket = null; retry(false); } });
    ws.addEventListener("error", () => { try { ws.close(); } catch { /* already closing */ } });
  };

  // A page left open out of sight would keep renewing all day: leave the room after a
  // minute out of sight, and rejoin (catching up on changes) when the page is seen again.
  // Seeing the page also retries a room that gave up earlier.
  const leave = () => {
    hiddenTimer = null;
    if (closed || document.visibilityState === "visible") return;
    away = true;
    clearTimers();
    const ws = socket;
    socket = null;
    setOpen(false);
    try { ws?.close(); } catch { /* already closed */ }
  };
  const onVisibility = () => {
    if (closed) return;
    if (document.visibilityState !== "visible") {
      if (!hiddenTimer && !away) hiddenTimer = setTimeout(leave, HIDDEN_LEAVE_MS);
      return;
    }
    if (hiddenTimer) { clearTimeout(hiddenTimer); hiddenTimer = null; }
    away = false;
    if (!socket && !connecting && timers.size === 0) { attempt = 0; void connect(); }
  };
  document.addEventListener("visibilitychange", onVisibility);

  // Saves close together share one "changed" (the latest target), and the last one always goes out.
  let changedAt = -Infinity;
  let changedTarget: string | undefined;
  let changedTimer: ReturnType<typeof setTimeout> | null = null;
  const sendChanged = () => {
    changedTimer = null;
    changedAt = Date.now();
    if (socket?.readyState === 1) socket.send(JSON.stringify({ type: "changed", target: changedTarget }));
  };

  void connect();
  onVisibility(); // a page opened out of sight starts its countdown
  return {
    connected: () => open,
    notifyChanged: target => {
      changedTarget = target;
      if (closed || changedTimer) return;
      const wait = changedAt + CHANGED_GAP_MS - Date.now();
      if (wait <= 0) sendChanged(); else changedTimer = setTimeout(sendChanged, wait);
    },
    notifyEditing: target => { if (socket?.readyState === 1) socket.send(JSON.stringify({ type: "editing", target })); },
    close: () => {
      closed = true;
      clearTimers();
      document.removeEventListener("visibilitychange", onVisibility);
      if (hiddenTimer) clearTimeout(hiddenTimer);
      if (changedTimer) clearTimeout(changedTimer);
      const ws = socket;
      socket = null;
      try { ws?.close(); } catch { /* already closed */ }
    },
  };
}
