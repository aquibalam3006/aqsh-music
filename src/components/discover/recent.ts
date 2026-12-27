import { useMemo, useSyncExternalStore } from "react";
import type { PlayerTrack } from "@/components/player/queue";

/*
 * Songs this listener played from the search page, newest first. Kept in this browser only, one
 * list per account, so another account on the same computer never sees it.
 */

const MAX = 20;
const CHANGED = "aqsh-search-recent";
const key = (owner: string) => `aqsh-search-recent:${owner}`;

const isTrack = (t: unknown): t is PlayerTrack => {
  const x = t as PlayerTrack | null;
  return !!x && typeof x.id === "string" && typeof x.title === "string" && typeof x.artist === "string";
};
function parse(raw: string): PlayerTrack[] {
  try {
    const list: unknown = JSON.parse(raw);
    return Array.isArray(list) ? list.filter(isTrack) : [];
  } catch {
    return [];
  }
}
function read(owner: string): string {
  try {
    return localStorage.getItem(key(owner)) ?? "[]";
  } catch {
    return "[]"; // storage blocked: no history
  }
}
function write(owner: string, list: PlayerTrack[]) {
  try {
    localStorage.setItem(key(owner), JSON.stringify(list.slice(0, MAX)));
  } catch {}
  window.dispatchEvent(new Event(CHANGED));
}

export const remember = (owner: string, track: PlayerTrack) => write(owner, [track, ...parse(read(owner)).filter((t) => t.id !== track.id)]);
export const forget = (owner: string, id: string) => write(owner, parse(read(owner)).filter((t) => t.id !== id));
export const forgetAll = (owner: string) => write(owner, []);

const subscribe = (change: () => void) => {
  window.addEventListener(CHANGED, change);
  window.addEventListener("storage", change);
  return () => {
    window.removeEventListener(CHANGED, change);
    window.removeEventListener("storage", change);
  };
};

export function useRecent(owner: string): PlayerTrack[] {
  const raw = useSyncExternalStore(subscribe, () => read(owner), () => "[]");
  return useMemo(() => parse(raw), [raw]);
}
