"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { StudyAudioPlayer } from "@/lib/studyAudio/player";
import { onAccountDataQuiesce } from "@/lib/accountReset";

type StudyAudio = { player: StudyAudioPlayer; state: ReturnType<StudyAudioPlayer['snapshot']> };

export function useStudyAudio(existing?: StudyAudio) {
  const [localPlayer] = useState(() => existing ? null : new StudyAudioPlayer());
  const player = existing?.player ?? localPlayer!;
  const state = useSyncExternalStore(player.subscribe, player.snapshot, player.snapshot);
  useEffect(() => onAccountDataQuiesce(() => { player.pause(); }), [player]);
  useEffect(() => {
    if (existing) return;
    void player.load();
    return () => player.dispose();
  }, [player, !!existing]);
  return { player, state };
}
