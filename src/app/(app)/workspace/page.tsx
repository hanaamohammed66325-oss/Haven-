"use client";

import { usePageTitle } from "@/i18n";
import { WorkspaceHub } from "@/components/workspaceHub/WorkspaceHub";

export default function WorkspacePage() {
  usePageTitle("nav_workspace");
  return <WorkspaceHub />;
}
