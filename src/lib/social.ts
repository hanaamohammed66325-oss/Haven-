import { supabase } from "./supabase";
import { toISODate } from "./dates";

export const usernamePattern = "[a-zA-Z0-9._]{5,20}";
// Friend details and optional current-GPA sharing (Hanaa, 2026-12-05: enabled for the public release).
export const FRIEND_LEAGUE_DETAILS = true;
export const FRIEND_CURRENT_GPA = true;

export type FriendStatus = "friend" | "received" | "sent" | "blocked";
export type Connection = { id: string; name: string; status: FriendStatus };
export type AcceptedFriend = Pick<Connection, "id" | "name">;
export type Match = { name: string; status: FriendStatus | null };
export type Username = { name: string | null; changeAfter: string | null };
export type FriendAction = "accept" | "remove" | "block" | "unblock";
export type SharedGpa = { value: number; scale: number };
export type FriendGpaKind = "cumulative" | "semester";
export type FriendGpas = Partial<Record<FriendGpaKind, SharedGpa>>;
export type FriendSharing = { presence: boolean; cumulative?: boolean; semester?: boolean };
export type FriendGpaSnapshot = {
  semesterId: string;
  scale: number;
  system: string;
  values: Partial<Record<FriendGpaKind, number | null>>;
};

export interface FriendRanking {
  username: string;
  displayName?: string | null;
  badgeTier?: number | null;
  badges: string[] | null;
  streak: number | null;
  lastActive: string | null;
  outfit: string[] | null;
  sessions: number | null;
  minutes: number | null;
  xp?: number;
  isMe: boolean;
  periods?: Record<"week" | "month", { minutes: number; sessions: number }>;
  badgeHistory?: Partial<Record<number, string[]>>;
  awake?: boolean;
  currentGpa?: FriendGpas;
}

export interface FriendProfile {
  username: string;
  name: string | null;
  photo: string | null;
  term: string | null;
  university: string | null;
  level: string | null;
  major: string | null;
  currentGpa?: FriendGpas;
}

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.code === "PGRST202" ? "offline" : "failed");
  if (data?.error) throw new Error(data.error);
  return data as T;
}

export function username(name?: string) {
  return call<Username>("haven_username", name === undefined ? {} : { p_name: name });
}

export function connections() {
  return call<Connection[]>("haven_friends", { p_action: "list" });
}

export async function friendRankings(today = toISODate(new Date()), details = false) {
  if (details && FRIEND_LEAGUE_DETAILS) {
    const { data, error } = await supabase.rpc(FRIEND_CURRENT_GPA ? "haven_league_details_v2" : "haven_league_details", { p_today: today });
    if (!error) return data as FriendRanking[];
    if (error.code !== "PGRST202") throw new Error("failed");
  }
  const { data, error } = await supabase.rpc("haven_friend_league", { p_today: today });
  if (!error) return data as FriendRanking[];
  if (error.code !== "PGRST202") throw new Error("failed");
  return call<FriendRanking[]>("haven_friend_cards", {});
}

export async function friendProfile(handle: string): Promise<FriendProfile | undefined> {
  if (!/^[a-z0-9._]{5,20}$/.test(handle)) return undefined;
  if (FRIEND_LEAGUE_DETAILS) {
    const { data, error } = await supabase.rpc(FRIEND_CURRENT_GPA ? "haven_friend_details_v2" : "haven_friend_details", { p_handle: handle });
    if (!error) return (data as FriendProfile[])[0];
    if (error.code !== "PGRST202") throw new Error("failed");
  }
  const rows = await call<FriendProfile[]>("haven_friend_cards", { p_handle: handle });
  return rows[0];
}

export function friendLeagueParticipation(participates?: boolean) {
  return call<boolean>("haven_league_participation", participates === undefined ? {} : { p_participates: participates });
}

export const FRIEND_SHARING_CHANGED = "haven-friend-sharing-changed";

export function friendSharing(update: Partial<FriendSharing> = {}, snapshot?: FriendGpaSnapshot) {
  const args: Record<string, unknown> = {};
  if (update.presence !== undefined) args.p_presence = update.presence;
  if (!FRIEND_CURRENT_GPA) return call<FriendSharing>("haven_league_sharing", args);
  if (update.cumulative !== undefined) args.p_cumulative = update.cumulative;
  if (update.semester !== undefined) args.p_semester_gpa = update.semester;
  if (snapshot) {
    args.p_semester = snapshot.semesterId;
    args.p_scale = snapshot.scale;
    args.p_system = snapshot.system;
    args.p_values = snapshot.values;
  }
  return call<FriendSharing>("haven_league_sharing_v2", args);
}

export function sendFriendPresence(tab: string, visible: boolean) {
  return call<boolean>("haven_league_foreground", { p_tab: tab, p_visible: visible });
}

export async function acceptedFriends(): Promise<AcceptedFriend[]> {
  return (await connections()).filter(person => person.status === "friend");
}

export function lookupFriend(name: string) {
  return call<Match>("haven_friends", { p_action: "lookup", p_name: name });
}

export function sendFriend(name: string) {
  return call<object>("haven_friends", { p_action: "send", p_name: name });
}

export function changeFriend(action: FriendAction, id: string) {
  return call<object>("haven_friends", { p_action: action, p_target: id });
}

export function socialError(error: unknown) {
  switch (error instanceof Error ? error.message : "") {
    case "offline": return "social_offline";
    case "invalid": return "social_invalid";
    case "taken": return "social_taken";
    case "cooldown": return "social_cooldown";
    case "needName": return "social_needName";
    case "unavailable": return "social_noMatch";
    case "rate": return "social_rate";
    default: return "social_error";
  }
}
