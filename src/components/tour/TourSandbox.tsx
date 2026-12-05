"use client";

// The page's data during the tour: a copy in memory, never the account. Every
// store action inside only changes this copy, and it is gone when the tour ends
// or the page reloads, so nothing has to be undone. `accountId` is null inside,
// which also turns off the components that write on their own for an account.

import { useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { buildInitialData, DemoStoreProvider } from "@/components/DemoStore";
import { useStore, type StoreValue } from "@/store";
import { useTourState } from "@/lib/tour/state";
import { localizeDemo } from "@/lib/tour/demoData";
import { TourContext } from "./TourContext";

const TourGroupRoom = dynamic(() => import("./TourGroupRoom").then((m) => m.TourGroupRoom));

function SandboxStore({ demo, children }: { demo: boolean; children: ReactNode }) {
  const real = useStore();
  const [props] = useState(() => sandboxProps(real, demo));
  return <DemoStoreProvider {...props}>{children}</DemoStoreProvider>;
}

function sandboxProps(real: StoreValue, demo: boolean) {
  const referral = { ...real.referralProgram, controller: undefined, accountId: null };
  const identity = { language: real.language, theme: real.theme, haviName: real.haviName, profileName: real.profileName, email: real.email, profilePhoto: real.profilePhoto, onboardingSeen: true };
  if (demo) return { referral, initial: { ...localizeDemo(buildInitialData(), real.language), ...identity } };
  return {
    referral,
    decorated: true,
    initial: real,
    pinned: {
      universityPolicy: real.universityPolicy,
      policyOptions: real.policyOptions,
      publishedCalendar: real.publishedCalendar,
      activeSemesterId: real.activeSemesterId,
      semesterOptions: real.semesterOptions,
      displayXp: real.displayXp,
    },
  };
}

export function TourSandbox({ children }: { children: ReactNode }) {
  const tour = useTourState();
  if (!tour.active) return <>{children}</>;
  return (
    <TourContext.Provider value={true}>
      <SandboxStore key={tour.generation} demo={tour.demo}>
        {tour.scene === "groupRoom" ? <TourGroupRoom /> : children}
      </SandboxStore>
    </TourContext.Provider>
  );
}
