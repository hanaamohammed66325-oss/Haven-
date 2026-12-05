"use client";

import { useMemo } from "react";
import { semesterGPA, projectedCumulativeGpa } from "@/lib/grades";
import { captureGpaSystem } from "@/lib/gpaSystem";
import { FRIEND_CURRENT_GPA, type FriendGpaSnapshot, type FriendSharing } from "@/lib/social";
import { useScheme, useStore } from "@/store";

export function useFriendGpaSnapshot(enabled: boolean): FriendGpaSnapshot | undefined {
  const { hydrated, accountId, authStatus, activeSemesterId, historicalSemesterId, courses, academic,
    cumulativeGpa, cumulativeHours, cumulativeGpaSystem } = useStore();
  const scheme = useScheme();

  return useMemo(() => {
    if (!FRIEND_CURRENT_GPA || !enabled || !hydrated || !accountId || authStatus !== "signedIn" || !activeSemesterId || historicalSemesterId) return;
    const { max, percent, bands } = captureGpaSystem(scheme);
    return {
      semesterId: activeSemesterId,
      scale: max,
      system: JSON.stringify([max, percent, bands.map(({ letter, points }) => [letter, points])]),
      values: {
        cumulative: projectedCumulativeGpa(courses, cumulativeGpa, cumulativeHours, scheme, academic, cumulativeGpaSystem),
        semester: semesterGPA(courses, scheme),
      },
    };
  }, [enabled, hydrated, accountId, authStatus, activeSemesterId, historicalSemesterId, courses, scheme, academic,
    cumulativeGpa, cumulativeHours, cumulativeGpaSystem]);
}

export function selectedFriendGpas(snapshot: FriendGpaSnapshot | undefined, sharing?: Partial<FriendSharing>) {
  if (!snapshot || !(sharing?.cumulative || sharing?.semester)) return;
  return {
    ...snapshot,
    values: {
      ...(sharing.cumulative ? { cumulative: snapshot.values.cumulative } : {}),
      ...(sharing.semester ? { semester: snapshot.values.semester } : {}),
    },
  };
}
