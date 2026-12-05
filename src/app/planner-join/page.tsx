"use client";
// Opening a shared planner's invite link: join, then go to the planner.
import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Press, PressLink } from "@/components/motion/Press";
import { useStore } from "@/store";
import { useT } from "@/i18n";
import { getSharedPlanner, joinSharedPlanner } from "@/lib/sharedPlanner";

export default function PlannerJoinPage() {
  return <Suspense><Join /></Suspense>;
}

function Join() {
  const { t } = useT();
  const { authStatus, hydrated, profileName } = useStore();
  const code = (useSearchParams().get("code") ?? "").toLowerCase();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const valid = /^[0-9a-f]{32}$/.test(code);

  const join = async () => {
    if (busy || !valid) return;
    setBusy(true); setError(false);
    try {
      const id = await joinSharedPlanner(code, profileName || "—");
      const planner = await getSharedPlanner(id).catch(() => null);
      router.replace(`${planner?.semester.purpose === "workspace" ? "/workspace/projects/" : "/schedule/"}?planner=${id}`);
    } catch { setError(true); setBusy(false); }
  };

  return (
    <main className="mx-auto flex max-w-lg flex-col gap-4 p-6">
      <h1 className="font-display text-2xl" style={{ color: "var(--color-ink)" }}>{t("sharedJoinTitle")}</h1>
      {!valid || error ? (
        <p className="text-sm" style={{ color: "var(--color-danger)" }}>{t("sharedJoinFailed")}</p>
      ) : authStatus === "signedOut" ? (
        <>
          <p className="text-sm" style={{ color: "var(--color-muted)" }}>{t("sharedJoinSignIn")} {t("sharedJoinReopen")}</p>
          <PressLink lift="none" className="haven-btn self-start rounded-xl px-5 py-2 text-sm font-medium" href="/signin">{t("authSignIn")}</PressLink>
        </>
      ) : (
        <>
          <p className="text-sm" style={{ color: "var(--color-muted)" }}>{t("sharedJoinHint")}</p>
          <Press lift="none" className="haven-btn self-start rounded-xl px-5 py-2 text-sm font-medium disabled:opacity-60"
            disabled={busy || !hydrated} onClick={() => void join()}>
            {busy ? t("sharedJoining") : t("sharedJoinGo")}
          </Press>
        </>
      )}
    </main>
  );
}
