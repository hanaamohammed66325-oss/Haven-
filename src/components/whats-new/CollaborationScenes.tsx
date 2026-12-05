"use client";

import { useEffect, useRef, useState } from "react";
import { PlannerDayGrid, PlannerDayRow, PlannerNoteChip } from "@/components/PlannerDayParts";
import { editorColorAt } from "@/components/workspaceHub/EditingMarks";
import { SharedGpaCards } from "@/components/workspaceHub/FriendLeaderboard";
import { FriendGpaControls } from "@/components/workspaceHub/FriendSharingSettings";
import { UsernameEditor } from "@/components/workspaceHub/UsernameForm";
import { useT } from "@/i18n";
import type { FriendGpaKind, FriendGpas } from "@/lib/social";
import css from "./journey.module.css";

const sampleUsername = "study_demo";
const emptyUsername = { name: null, changeAfter: null };
const sampleRows = [
  { day: 1, label: "whatsnew_planner_demo_assignment", editor: { userId: "study-demo", username: "@study_demo", target: "day:2:1", color: editorColorAt(0) } },
  { day: 3, label: "whatsnew_planner_demo_review", editor: { userId: "planner-demo", username: "@planner_demo", target: "day:2:3", color: editorColorAt(1) } },
] as const;

function usePlayback(length: number, delay = 85) {
  const [frame, setFrame] = useState(length);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let step = 0;
    setFrame(step);
    const timer = window.setInterval(() => {
      setFrame(++step);
      if (step >= length) window.clearInterval(timer);
    }, delay);
    return () => window.clearInterval(timer);
  }, [delay, length]);
  return frame;
}

export function UsernameScene() {
  const { t } = useT();
  const frame = usePlayback(sampleUsername.length, 115);
  return <div className={css.collaborationScene} role="img" aria-label={t("whatsnew_username_demo")}>
    <div inert>
      <UsernameEditor current={emptyUsername} draft={sampleUsername.slice(0, frame)} />
    </div>
  </div>;
}

export function SharedPlannerScene() {
  const { t } = useT();
  const longestText = Math.max(...sampleRows.map(row => t(row.label).length));
  const frame = usePlayback(longestText + 7);
  return <div className={css.collaborationScene} role="img" aria-label={t("whatsnew_planner_demo")}>
    <div inert>
      <PlannerDayGrid>
        {sampleRows.map(({ day, label, editor }, index) => {
          const text = t(label);
          const elapsed = Math.max(0, frame - index * 4);
          const saved = elapsed > text.length + 2;
          const editors = [editor];
          return <PlannerDayRow key={day} day={day} editors={saved ? undefined : editors}
            animatedDraft={saved ? "" : text.slice(0, elapsed)}>
            {saved && <PlannerNoteChip note={{ text, color: "#477680" }} editors={editors} />}
          </PlannerDayRow>;
        })}
      </PlannerDayGrid>
    </div>
  </div>;
}

export function GpaSharingScene() {
  const { t } = useT();
  const [sharing, setSharing] = useState({ cumulative: false, semester: false });
  const interacted = useRef(false);

  useEffect(() => {
    const delay = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 650;
    const timer = window.setTimeout(() => {
      if (!interacted.current) setSharing(current => ({ ...current, cumulative: true }));
    }, delay);
    return () => window.clearTimeout(timer);
  }, []);
  const change = (kind: FriendGpaKind, enabled: boolean) => {
    interacted.current = true;
    setSharing(current => ({ ...current, [kind]: enabled }));
  };
  const gpas: FriendGpas = {
    cumulative: sharing.cumulative ? { value: 4.18, scale: 5 } : undefined,
    semester: sharing.semester ? { value: 4.75, scale: 5 } : undefined,
  };
  return <div className={`${css.collaborationScene} ${css.gpaExample}`} role="group" aria-label={t("whatsnew_scene_example")}>
    <span className={css.counter}>{t("whatsnew_scene_example")}</span>
    <FriendGpaControls settings={sharing} onChange={change} />
    <SharedGpaCards gpas={gpas} />
  </div>;
}
