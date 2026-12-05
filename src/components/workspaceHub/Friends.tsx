"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { InteractionButton } from "@/components/motion/Interaction";
import { useT } from "@/i18n";
import { Card } from "@/components/Card";
import { Toggle } from "@/components/RemindersSettings";
import { useStore } from "@/store";
import type { TranslationKey } from "@/i18n/translations/en";
import { changeFriend, connections, lookupFriend, sendFriend, socialError, usernamePattern, type Connection, type FriendAction, type Match } from "@/lib/social";
import s from "./social.module.css";
import { FriendLeaderboard } from "./FriendLeaderboard";
import { friendProfileHref, useLeagueDashboardPreference } from "./useFriendLeague";

const sections = [
  ["received", "social_receivedList"],
  ["sent", "social_sentList"],
  ["friend", "hub_friends"],
  ["blocked", "social_blockedList"],
] as const;

export function Friends() {
  const { t } = useT();
  const { accountId } = useStore();
  const { enabled, setEnabled } = useLeagueDashboardPreference(accountId);
  const [people, setPeople] = useState<Connection[]>();
  const [query, setQuery] = useState("");
  const [match, setMatch] = useState<Match>();
  const [message, setMessage] = useState<TranslationKey>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    connections().then(list => { if (live) setPeople(list); }, error => {
      if (live) setMessage(socialError(error));
    });
    return () => { live = false; };
  }, []);

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage(undefined);
    setMatch(undefined);
    try { setMatch(await lookupFriend(query)); }
    catch (error) { setMessage(socialError(error)); }
    finally { setBusy(false); }
  }

  async function update(action: FriendAction | "send", value: string) {
    if (busy) return;
    setBusy(true);
    setMessage(undefined);
    try {
      if (action === "send") await sendFriend(value);
      else await changeFriend(action, value);
      setMatch(undefined);
      setPeople(await connections());
    } catch (error) {
      setMessage(socialError(error));
    } finally {
      setBusy(false);
    }
  }

  function action(label: TranslationKey, command: FriendAction | "send", value: string, primary = false) {
    return <InteractionButton className={primary ? s.primary : s.secondary} type="button" disabled={busy}
      onClick={() => void update(command, value)}>{t(label)}</InteractionButton>;
  }

  return (
    <div className={s.page}>
      <Link href="/workspace/" className={s.link}>{t("nav_workspace")}</Link>
      <h1 className="font-display text-[34px] leading-tight">{t("hub_friends")}</h1>
      <FriendLeaderboard revision={people} />
      {accountId && <Card padding="p-5" className="flex items-center justify-between gap-3" data-tour="friends-dashboard">
        <p className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">{t("social_dashboardFriends")}</p>
        <Toggle label={t("social_dashboardFriends")} checked={enabled} onChange={setEnabled} />
      </Card>}
      <section className={`haven-card ${s.panel}`} data-tour="friends-search">
        <form className={s.editor} onSubmit={search}>
          <label htmlFor="friend-search">{t("social_searchLabel")}</label>
          <div className={s.controls}>
            <input id="friend-search" dir="ltr" value={query} pattern={usernamePattern} maxLength={20}
              required disabled={!people || busy} autoCapitalize="none" autoCorrect="off" spellCheck={false}
              onChange={event => { setQuery(event.target.value.toLowerCase()); setMatch(undefined); setMessage(undefined); }} />
            <InteractionButton type="submit" className={s.primary} disabled={!people || busy}>{t("social_search")}</InteractionButton>
          </div>
        </form>
        <div role="status">
          {message && <p className={s.muted}>{t(message)}</p>}
          {!people && !message && <p className={s.muted}>{t("social_loading")}</p>}
          {message === "social_needName" && <Link href="/profile/#username" className={s.link}>{t("social_username")}</Link>}
        </div>
        {match && <div className={s.row}>
          {match.status === "friend"
            ? <Link className={s.link} href={friendProfileHref(match.name)}><bdi>@{match.name}</bdi></Link>
            : <bdi className={s.handle}>@{match.name}</bdi>}
          {match.status
            ? <span className={s.muted}>{t(sections.find(([status]) => status === match.status)![1])}</span>
            : action("social_send", "send", match.name, true)}
        </div>}
      </section>
      {people?.length === 0 && <p className={s.muted}>{t("social_empty")}</p>}
      {sections.map(([status, heading]) => {
        const rows = people?.filter(person => person.status === status);
        if (!rows?.length) return null;
        return <section key={status} className={`haven-card ${s.panel}`}>
          <h2 className="font-display text-xl">{t(heading)}</h2>
          <ul className={s.list}>{rows.map(person => <li className={s.row} key={person.id}>
            {status === "friend"
              ? <Link className={s.link} href={friendProfileHref(person.name)}><bdi>@{person.name}</bdi></Link>
              : <bdi className={s.handle}>@{person.name}</bdi>}
            <div className={s.actions}>
              {status === "received" && action("social_accept", "accept", person.id, true)}
              {status === "blocked"
                ? action("social_unblock", "unblock", person.id)
                : <>
                  {action(status === "received" ? "social_decline" : status === "sent" ? "social_cancel" : "remove", "remove", person.id)}
                  {action("social_block", "block", person.id)}
                </>}
            </div>
          </li>)}</ul>
        </section>;
      })}
    </div>
  );
}
