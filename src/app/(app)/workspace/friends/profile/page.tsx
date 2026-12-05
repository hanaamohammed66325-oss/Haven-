"use client";

import { FriendProfileView } from "@/components/workspaceHub/FriendLeaderboard";
import { usePageTitle } from "@/i18n";

export default function FriendProfilePage() {
  usePageTitle("social_friendProfile");
  return <FriendProfileView />;
}
