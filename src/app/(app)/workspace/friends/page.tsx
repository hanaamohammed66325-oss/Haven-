"use client";

import { usePageTitle } from "@/i18n";
import { Friends } from "@/components/workspaceHub/Friends";

export default function FriendsPage() {
  usePageTitle("hub_friends");
  return <Friends />;
}
