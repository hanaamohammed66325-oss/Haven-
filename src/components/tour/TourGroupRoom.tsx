"use client";

// A practice group room for the tour: the real room on the pretend server from
// lib/study/demo.ts, which lives in this page's memory and talks to nothing.

import { useEffect, useRef, useState } from "react";
import { useT } from "@/i18n";
import { useStore } from "@/store";
import { Press } from "@/components/motion/Press";
import { GLASS } from "@/components/pomodoro/glass";
import { StudyRoom } from "@/components/study/StudyRoom";
import { DemoStudyServer, DEMO_GROUP, DEMO_ME } from "@/lib/study/demo";
import { browserEnv, createGroupSession, type GroupSession } from "@/lib/study/session";

export function TourGroupRoom() {
  const { t } = useT();
  const { profileName, pomodoroSettings } = useStore();
  const [server] = useState(() => {
    const s = new DemoStudyServer(profileName || "Havi", "#a8d98a", "#edb7c8", 0);
    s.setOnline(s.members[1].userId, true);
    return s;
  });
  const [session, setSession] = useState<GroupSession | null>(null);
  const page = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const s = createGroupSession(DEMO_GROUP, DEMO_ME, server.transport, browserEnv());
    setSession(s);
    return () => s.dispose();
  }, [server]);

  // The room fills the space left under the strip, like the real group page.
  useEffect(() => {
    const fit = () => { if (page.current) page.current.style.height = `${Math.max(1, window.innerHeight - page.current.getBoundingClientRect().top)}px`; };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  return (
    <div ref={page} className="relative min-h-0 overflow-hidden" style={{ background: "#10271f" }}>
      {session && (
        <StudyRoom session={session} myId={DEMO_ME} night={false} handheld={browserEnv().handheld} onExit={() => {}}
          initialDurations={{ study: pomodoroSettings.focusMinutes, rest: pomodoroSettings.shortBreakMinutes }}
          navigation={<Press data-tour="study-room-invite" style={GLASS} className="pointer-events-auto inline-flex items-center rounded-full px-3 py-2 text-xs font-medium">{t("study_inviteFriends")}</Press>}
          harvest={{ pads: server.harvest, details: server.harvestDetails, members: server.members.map((m) => ({ userId: m.userId, former: false, displayName: m.displayName, flowerColor: m.flowerColor, haviColor: m.haviColor })) }} />
      )}
    </div>
  );
}
