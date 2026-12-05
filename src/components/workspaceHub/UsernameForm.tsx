"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import { InteractionButton } from "@/components/motion/Interaction";
import { useT } from "@/i18n";
import type { TranslationKey } from "@/i18n/translations/en";
import { socialError, username, usernamePattern, type Username } from "@/lib/social";
import s from "./social.module.css";

export function UsernameForm() {
  const [current, setCurrent] = useState<Username>();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<TranslationKey>("social_loading");

  useEffect(() => {
    let live = true;
    username().then(value => {
      if (!live) return;
      setCurrent(value);
      setDraft(value.name ?? "");
      setMessage("social_nameHelp");
    }, error => { if (live) setMessage(socialError(error)); });
    return () => { live = false; };
  }, []);

  const changesLocked = Boolean(current?.changeAfter && Date.parse(current.changeAfter) > Date.now());
  const editable = Boolean(current) && !changesLocked;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editable || busy) return;
    setBusy(true);
    try {
      const value = await username(draft);
      setCurrent(value);
      setDraft(value.name ?? "");
      setMessage("social_saved");
    } catch (error) {
      setMessage(socialError(error));
    } finally {
      setBusy(false);
    }
  }

  return <UsernameEditor anchor="username" current={current} draft={draft} busy={busy} changesLocked={changesLocked}
    message={message} onSubmit={submit} onDraft={value => { setDraft(value); setMessage("social_nameHelp"); }} />;
}

export function UsernameEditor({
  anchor, current, draft, busy = false, changesLocked = false, message = "social_nameHelp", onSubmit, onDraft,
}: {
  anchor?: string;
  current?: Username;
  draft: string;
  busy?: boolean;
  changesLocked?: boolean;
  message?: TranslationKey;
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
  onDraft?: (value: string) => void;
}) {
  const { t, lang } = useT();
  const id = useId();
  const editable = Boolean(current) && !changesLocked;
  return (
    <form id={anchor} className={s.editor} onSubmit={onSubmit} data-username-editor>
      <label htmlFor={id}>{t("social_username")}</label>
      {current && (
        <div className={s.controls}>
          <input id={id} dir="ltr" value={draft} autoCapitalize="none" autoCorrect="off" spellCheck={false}
            aria-describedby={id + "-help"} pattern={usernamePattern} maxLength={20} required
            readOnly={!editable || busy || !onDraft} onChange={event => onDraft?.(event.target.value.toLowerCase())} />
          {editable && <InteractionButton type="submit" className={s.primary} disabled={busy || draft === (current?.name ?? "")}>{t("save")}</InteractionButton>}
        </div>
      )}
      <p id={id + "-help"} className={s.muted} role="status">
        {t(changesLocked && message === "social_nameHelp" ? "social_nextChange" : message)}
        {changesLocked && current?.changeAfter && (
          <> {new Intl.DateTimeFormat(lang, { dateStyle: "medium" }).format(new Date(current.changeAfter))}</>
        )}
      </p>
    </form>
  );
}
