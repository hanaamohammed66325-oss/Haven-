import { CLOUDFLARE_API_URL } from "../cloudflareConfig";
import { supabase } from "../supabase";
import type { ChannelHandlers, PresenceState, StudyChannel } from "./session";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TOPIC = /^study:([0-9a-f-]{36}):(\d+)$/i;

export async function openCloudflareChannel(topic: string, myId: string, handlers: ChannelHandlers): Promise<StudyChannel> {
  if (!CLOUDFLARE_API_URL || !UUID.test(myId)) throw Error("cloudflare_unavailable");
  const match = TOPIC.exec(topic);
  if (!match || !UUID.test(match[1])) throw Error("invalid_room_topic");
  const requestTicket = async () => {
    const { data: { session }, error } = await supabase.auth.getSession();
    if (error || !session || session.user.id !== myId) throw Error("room_auth_unavailable");
    const answer = await fetch(`${CLOUDFLARE_API_URL}/study/ticket`, {
      method: "POST",
      headers: { authorization: `Bearer ${session.access_token}`, "content-type": "application/json" },
      body: JSON.stringify({ group: match[1] }),
      signal: AbortSignal.timeout(8000),
    });
    if (!answer.ok) throw Error("room_ticket_unavailable");
    const ticket = await answer.json() as { ticket?: unknown; epoch?: unknown };
    if (typeof ticket.ticket !== "string" || ticket.epoch !== Number(match[2])) throw Error("room_epoch_changed");
    return ticket.ticket;
  };
  const ticket = await requestTicket();
  const url = new URL(`${CLOUDFLARE_API_URL}/study/room`);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("ticket", ticket);
  const socket = new WebSocket(url);
  const pending = new Map<string, { resolve: (ok: boolean) => void; timer: ReturnType<typeof setTimeout> }>();
  let closed = false;
  let renewal: ReturnType<typeof setTimeout> | undefined;
  let renewalAck: ReturnType<typeof setTimeout> | undefined;
  const connectDeadline = setTimeout(() => unavailable(), 8000);
  const renew = async () => {
    try {
      const next = await requestTicket();
      if (closed) return;
      renewalAck = setTimeout(() => unavailable(), 8000);
      socket.send(JSON.stringify({ type: "reauthorize", ticket: next }));
    } catch { unavailable(); }
  };
  socket.addEventListener("open", () => {
    if (closed) { socket.close(); return; }
    clearTimeout(connectDeadline);
    renewal = setTimeout(renew, 30_000);
    handlers.onStatus("subscribed");
  });
  socket.addEventListener("message", event => {
    if (closed || typeof event.data !== "string") return;
    let message: Record<string, unknown>;
    try { message = JSON.parse(event.data) as Record<string, unknown>; } catch { return; }
    if (message.type === "revoked") { unavailable(); socket.close(); return; }
    if (message.type === "reauthorized") {
      clearTimeout(renewalAck);
      clearTimeout(renewal);
      renewal = setTimeout(renew, 30_000);
      return;
    }
    if (message.type === "changed") handlers.onChanged(typeof message.version === "number" && Number.isSafeInteger(message.version) ? message.version : null);
    if (message.type === "poke" && typeof message.target === "string" && typeof message.tap === "string") handlers.onPoke(message.target, message.tap);
    if (message.type === "presence" && message.presence && typeof message.presence === "object" && !Array.isArray(message.presence))
      handlers.onPresence(message.presence as PresenceState);
    if (message.type === "poke_ack" && typeof message.tap === "string") {
      const item = pending.get(message.tap);
      if (item) { clearTimeout(item.timer); pending.delete(message.tap); item.resolve(true); }
    }
  });
  const closeConnection = (notify: boolean) => {
    if (closed) return;
    closed = true;
    clearTimeout(connectDeadline);
    clearTimeout(renewal);
    clearTimeout(renewalAck);
    for (const item of pending.values()) { clearTimeout(item.timer); item.resolve(false); }
    pending.clear();
    try { socket.close(); } catch { /* The browser may already be closing. */ }
    if (notify) handlers.onStatus("closed");
  };
  const unavailable = () => closeConnection(true);
  socket.addEventListener("error", unavailable);
  socket.addEventListener("close", unavailable);
  const channel: StudyChannel = {
    sendPoke: async (target, tap) => {
      if (closed || socket.readyState !== WebSocket.OPEN || !UUID.test(target) || !UUID.test(tap)) return false;
      return new Promise<boolean>(resolve => {
        const timer = setTimeout(() => { pending.delete(tap); resolve(false); }, 1200);
        pending.set(tap, { resolve, timer });
        try { socket.send(JSON.stringify({ type: "poke", target, tap })); }
        catch { clearTimeout(timer); pending.delete(tap); resolve(false); }
      });
    },
    async track(awake, seenAt) {
      if (closed || socket.readyState !== WebSocket.OPEN) throw Error("room_disconnected");
      socket.send(JSON.stringify({ type: "track", awake, seenAt }));
    },
    async close() {
      closeConnection(false);
    },
  };
  return channel;
}
