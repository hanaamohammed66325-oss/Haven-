"use client";

import { useEffect, useRef, useState } from "react";
import { FRIEND_CURRENT_GPA, FRIEND_LEAGUE_DETAILS, FRIEND_SHARING_CHANGED, friendSharing, sendFriendPresence, type FriendGpaSnapshot, type FriendSharing } from "@/lib/social";
import { useStore } from "@/store";
import { selectedFriendGpas, useFriendGpaSnapshot } from "./useFriendGpaSnapshot";

export function FriendPresence() {
  const { accountId, authStatus } = useStore();
  const [sharing, setSharing] = useState<{ accountId: string; settings: FriendSharing }>();
  const settings = sharing?.accountId === accountId ? sharing?.settings : undefined;
  const snapshot = useFriendGpaSnapshot(Boolean(settings?.semester || settings?.cumulative));
  const packet = JSON.stringify(selectedFriendGpas(snapshot, settings));
  const published = useRef<string | undefined>(undefined);
  const publishing = useRef(Promise.resolve());
  useEffect(() => {
    if (!FRIEND_LEAGUE_DETAILS || authStatus !== "signedIn" || !accountId || !crypto.randomUUID) return;
    const tab = crypto.randomUUID();
    let active = true;
    let optedIn = false;
    let visible: boolean | undefined;
    let revision = 0;
    let pending = Promise.resolve();
    const send = (next: boolean, renew = false) => {
      if (!optedIn || (!renew && next === visible)) return;
      visible = next;
      pending = pending.then(async () => {
        if ((!active && next) || visible !== next) return;
        try {
          if (!await sendFriendPresence(tab, next)) optedIn = false;
        }
        catch { if (visible === next) visible = undefined; }
      });
    };
    const syncVisibility = () => send(!document.hidden);
    const hide = () => send(false);
    const refresh = async () => {
      const current = ++revision;
      try {
        const settings = await friendSharing();
        if (!active || revision !== current) return;
        if (FRIEND_CURRENT_GPA) setSharing({ accountId, settings });
        optedIn = settings.presence;
        visible = undefined;
        if (!document.hidden) syncVisibility();
      } catch { /* Legacy server or temporary offline state. */ }
    };
    void refresh();
    const heartbeat = window.setInterval(() => {
      if (!document.hidden) send(true, true);
    }, 45_000);
    document.addEventListener("visibilitychange", syncVisibility);
    window.addEventListener("pageshow", syncVisibility);
    window.addEventListener("pagehide", hide);
    window.addEventListener(FRIEND_SHARING_CHANGED, refresh);
    return () => {
      active = false;
      hide();
      window.clearInterval(heartbeat);
      document.removeEventListener("visibilitychange", syncVisibility);
      window.removeEventListener("pageshow", syncVisibility);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener(FRIEND_SHARING_CHANGED, refresh);
    };
  }, [accountId, authStatus]);

  useEffect(() => {
    if (!packet || !accountId) {
      published.current = undefined;
      return;
    }
    const identity = `${accountId}:${packet}`;
    let active = true;
    let sending = false;
    const publish = () => {
      if (sending || published.current === identity || document.hidden) return;
      sending = true;
      publishing.current = publishing.current.then(async () => {
        try {
          if (!active || document.hidden) return;
          await friendSharing({}, JSON.parse(packet) as FriendGpaSnapshot);
          if (active) published.current = identity;
        } catch { /* Retry when connectivity or visibility returns. */ }
        finally { sending = false; }
      });
    };
    const timer = window.setTimeout(publish, 600);
    window.addEventListener("online", publish);
    document.addEventListener("visibilitychange", publish);
    return () => {
      active = false;
      window.clearTimeout(timer);
      window.removeEventListener("online", publish);
      document.removeEventListener("visibilitychange", publish);
    };
  }, [accountId, packet]);
  return null;
}
