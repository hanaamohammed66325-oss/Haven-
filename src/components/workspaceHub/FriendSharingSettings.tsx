"use client";

import { useEffect, useState } from "react";
import { Toggle } from "@/components/RemindersSettings";
import { useT } from "@/i18n";
import { FRIEND_CURRENT_GPA, FRIEND_LEAGUE_DETAILS, FRIEND_SHARING_CHANGED, friendSharing, type FriendGpaKind, type FriendSharing } from "@/lib/social";
import { useStore } from "@/store";
import { selectedFriendGpas, useFriendGpaSnapshot } from "./useFriendGpaSnapshot";

const gpaToggles = [["cumulative", "social_shareCurrentCumulative"], ["semester", "social_shareCurrentSemester"]] as const;

export function FriendSharingSettings() {
  const { t } = useT();
  const { accountId } = useStore();
  const [settings, setSettings] = useState<FriendSharing>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const snapshot = useFriendGpaSnapshot(Boolean(settings));
  useEffect(() => {
    if (!FRIEND_LEAGUE_DETAILS || !accountId) return;
    let current = true;
    void friendSharing().then(value => { if (current) setSettings(value); }, () => {});
    return () => { current = false; };
  }, [accountId]);

  async function update(key: keyof FriendSharing, value: boolean) {
    if (busy) return;
    setBusy(true);
    setError(false);
    try {
      const change = { [key]: value };
      setSettings(await friendSharing(change, selectedFriendGpas(snapshot, change)));
      window.dispatchEvent(new Event(FRIEND_SHARING_CHANGED));
    } catch { setError(true); }
    finally { setBusy(false); }
  }

  if (!accountId || !settings) return null;
  return <section className="mt-5 grid gap-3 border-t pt-4" style={{ borderColor: "var(--color-border)" }} data-tour="friend-sharing">
    <h3 className="text-sm font-semibold">{t("social_friendSharing")}</h3>
    <div className="flex items-center justify-between gap-3">
      <p className="min-w-0 text-sm">{t("social_sharePresence")}</p>
      <div className="shrink-0" inert={busy}>
        <Toggle label={t("social_sharePresence")} checked={settings.presence} onChange={value => void update("presence", value)} />
      </div>
    </div>
    {FRIEND_CURRENT_GPA && <FriendGpaControls settings={settings} busy={busy} onChange={(key, value) => void update(key, value)} />}
    {error && <p role="status" className="text-sm">{t("social_error")}</p>}
  </section>;
}

export function FriendGpaControls({ settings, busy, onChange }: {
  settings: Pick<FriendSharing, FriendGpaKind>;
  busy?: boolean;
  onChange: (key: FriendGpaKind, value: boolean) => void;
}) {
  const { t } = useT();
  return <>
    {gpaToggles.map(([key, label]) => <div key={key} className="flex items-center justify-between gap-3">
      <p className="min-w-0 text-sm">{t(label)}</p>
      <div className="shrink-0" inert={busy}>
        <Toggle label={t(label)} checked={settings[key] === true} onChange={value => onChange(key, value)} />
      </div>
    </div>)}
    <p className="text-xs" style={{ color: "var(--color-muted)" }}>{t("social_sharedGpaAudience")}</p>
  </>;
}
