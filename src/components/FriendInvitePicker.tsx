"use client";

import { useEffect, useState } from "react";
import { InteractionButton } from "@/components/motion/Interaction";
import { useT } from "@/i18n";
import { acceptedFriends, socialError, type AcceptedFriend } from "@/lib/social";
import type { TranslationKey } from "@/i18n/translations/en";

export function FriendInvitePicker({
  action, onChoose, exclude = [], loadFriends = acceptedFriends, disabled = false,
}: {
  action: "invite" | "add";
  onChoose: (id: string) => Promise<void | "member">;
  exclude?: readonly string[];
  loadFriends?: () => Promise<AcceptedFriend[]>;
  disabled?: boolean;
}) {
  const { t } = useT();
  const [friends, setFriends] = useState<AcceptedFriend[]>();
  const [chosen, setChosen] = useState<string[]>([]);
  const [pending, setPending] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<TranslationKey>();
  const [loadError, setLoadError] = useState<TranslationKey>();

  useEffect(() => {
    let live = true;
    loadFriends().then(list => {
      if (!live) return;
      setFriends(list);
    }, error => { if (live) setLoadError(socialError(error)); });
    return () => { live = false; };
  }, [loadFriends]);

  async function choose(friend: AcceptedFriend) {
    if (pending || disabled) return;
    setPending(friend.id);
    setFeedback(undefined);
    try {
      const result = await onChoose(friend.id);
      if (action === "invite" || result === "member") setChosen(ids => [...ids, friend.id]);
      setFeedback(result === "member" ? "friendInvite_member" : action === "invite" ? "friendInvite_sent" : "friendInvite_added");
    } catch (error) {
      setFeedback(socialError(error));
    } finally {
      setPending(null);
    }
  }

  const eligible = friends?.filter(friend => !exclude.includes(friend.id) && !chosen.includes(friend.id));
  const muted = { color: "var(--n-muted, var(--color-muted))" };
  const label = t(action === "invite" ? "friendInvite_invite" : "friendInvite_add");

  return (
    <section className="grid min-w-0 gap-2 text-sm" aria-label={t("friendInvite_title")}>
      <h3 className="min-w-0 font-medium">{t("friendInvite_title")}</h3>
      {loadError
        ? <p className="text-xs" role="status" style={muted}>{t(loadError)}</p>
        : !eligible?.length
          ? <p className="text-xs" style={muted}>{t(eligible ? "friendInvite_empty" : "social_loading")}</p>
          : <ul className="grid max-h-52 min-w-0 gap-1 overflow-y-auto">
            {eligible.map(friend => <li key={friend.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b py-1"
              style={{ borderColor: "var(--n-line, var(--color-border))" }}>
              <bdi className="min-w-0 font-medium [overflow-wrap:anywhere]">@{friend.name}</bdi>
              <InteractionButton type="button" className="min-h-11 max-w-full rounded-xl px-3 py-1.5 text-xs font-semibold disabled:opacity-60"
                style={{ background: "var(--n-soft, var(--color-primary-soft))" }}
                disabled={disabled || pending !== null} onClick={() => void choose(friend)}>
                {pending === friend.id ? t("social_loading") : label}
              </InteractionButton>
            </li>)}
          </ul>}
      {feedback && <p className="text-xs" role="status" style={muted}>{t(feedback)}</p>}
    </section>
  );
}
