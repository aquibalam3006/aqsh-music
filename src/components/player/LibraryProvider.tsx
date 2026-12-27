"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { setExternalLiked, setSongSaved } from "@/app/(site)/_account/library-actions";
import type { MeLibrary } from "@/app/api/me/library/route";
import { usePlayer } from "./PlayerProvider";
import { DEFAULT_HERO } from "@/lib/personalization";
import { externalKey, type ExternalRefSource } from "@/lib/external-ref";

/**
 * The signed-in listener's side of the player (Phase 4.2): which songs they
 * have saved and their playback preferences, from /api/me/library. Lives in
 * the (site) layout next to the player, so it survives navigation; it asks
 * again after every navigation (signing in or out is a navigation) and after
 * the listener changes something on their account pages.
 *
 * Preferences take effect at once: autoplay off stops the player after each
 * song, and explicit songs off takes them out of the queue.
 */

type Status = "loading" | "ready" | "error";
type SaveOutcome = "saved" | "removed" | "signed-out" | "error";

export type LibraryApi = {
  status: Status;
  signedIn: boolean;
  prefs: MeLibrary["prefs"];
  /** Personalized hero eligibility, as the server worked it out (Phase 5.1). */
  personalization: MeLibrary["personalization"];
  isSaved: (songId: string) => boolean;
  /** Save or unsave a song; updates at once and rolls back if the server refuses. */
  toggleSaved: (songId: string) => Promise<SaveOutcome>;
  /** The same for a Spotify or YouTube song: kept in the "Liked songs" playlist. */
  isLiked: (source: ExternalRefSource, id: string) => boolean;
  toggleLiked: (fields: Record<string, string> & { source: ExternalRefSource; externalId: string }) => Promise<SaveOutcome>;
  /** The listener's playlists, for the plus menu. */
  playlists: MeLibrary["playlists"];
  /** Who is signed in, for the header's menu. */
  me: MeLibrary["me"];
  refresh: () => void;
};

const DEFAULTS: MeLibrary = { signedIn: false, savedIds: [], likedKeys: [], playlists: [], me: null, prefs: { explicit: true, autoplay: true }, personalization: DEFAULT_HERO };
/** Seeding the player waits this long (ms) for the visitor's preferences, at most. */
const FIRST_LOAD_TIMEOUT = 4000;

const LibraryContext = createContext<LibraryApi | null>(null);

export function useLibrary(): LibraryApi {
  const api = useContext(LibraryContext);
  if (!api) throw new Error("useLibrary() needs a <LibraryProvider> above it.");
  return api;
}

export function LibraryProvider({ children }: { children: ReactNode }) {
  const player = usePlayer();
  const router = useRouter();
  const [status, setStatus] = useState<Status>("loading");
  const [data, setData] = useState<MeLibrary>(DEFAULTS);
  const pathname = useRef<string | null>(null);
  const request = useRef(0);

  const refresh = useCallback(function load(retry = false) {
    const id = ++request.current;
    const first = id === 1;
    fetch("/api/me/library", { cache: "no-store", signal: first ? AbortSignal.timeout(FIRST_LOAD_TIMEOUT) : undefined })
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const next = (await r.json()) as MeLibrary;
        if (id !== request.current) return; // a newer request is on its way
        setData(next);
        setStatus("ready");
      })
      .catch(() => {
        // Keep what we had (or the defaults); the player must work regardless.
        if (id !== request.current) return;
        setStatus((s) => (s === "loading" ? "error" : s));
        // A slow or failed first load would otherwise leave the default preferences in place for the
        // whole page load: try once more, without the time limit.
        if (first && !retry) setTimeout(() => { if (request.current === id) load(true); }, 1000);
      });
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  /** Called by <LibraryRouteWatcher> on every navigation. */
  const onNavigate = useCallback(
    (path: string) => {
      const before = pathname.current;
      pathname.current = path;
      if (before !== null && before !== path) refresh();
    },
    [refresh],
  );

  // Preferences → player.
  const { setAutoAdvance, drop, upcoming, current } = player;
  useEffect(() => {
    setAutoAdvance(data.prefs.autoplay);
  }, [data.prefs.autoplay, setAutoAdvance]);
  useEffect(() => {
    if (data.prefs.explicit) return;
    const explicit = upcoming.filter((t) => t.explicit && t.id !== current?.id).map((t) => t.id);
    if (explicit.length) drop(explicit);
  }, [data.prefs.explicit, upcoming, current?.id, drop]);

  const saved = useMemo(() => new Set(data.savedIds), [data.savedIds]);
  const isSaved = useCallback((id: string) => saved.has(id), [saved]);

  const toggleSaved = useCallback(
    async (songId: string): Promise<SaveOutcome> => {
      const want = !saved.has(songId);
      const apply = (on: boolean) =>
        setData((d) => ({
          ...d,
          savedIds: on ? [...d.savedIds.filter((x) => x !== songId), songId] : d.savedIds.filter((x) => x !== songId),
        }));
      apply(want);
      let outcome: SaveOutcome;
      try {
        const result = await setSongSaved(songId, want);
        outcome = result.status === "ok" ? (result.saved ? "saved" : "removed") : result.status;
      } catch {
        outcome = "error";
      }
      if (outcome === "signed-out" || outcome === "error") apply(!want);
      if (outcome === "signed-out") refresh();
      // Account pages list saved songs: show the change there too.
      else if (outcome !== "error" && pathname.current?.startsWith("/account")) router.refresh();
      return outcome;
    },
    [saved, refresh, router],
  );

  const liked = useMemo(() => new Set(data.likedKeys), [data.likedKeys]);
  const isLiked = useCallback((source: ExternalRefSource, id: string) => liked.has(externalKey(source, id)), [liked]);
  // One at a time: the first heart makes the playlist, and two at once would make two.
  const likes = useRef<Promise<unknown>>(Promise.resolve());
  const toggleLiked = useCallback<LibraryApi["toggleLiked"]>(
    async (fields) => {
      const key = externalKey(fields.source, fields.externalId);
      const want = !liked.has(key);
      const apply = (on: boolean) =>
        setData((d) => ({ ...d, likedKeys: on ? [...d.likedKeys.filter((x) => x !== key), key] : d.likedKeys.filter((x) => x !== key) }));
      apply(want);
      const task = likes.current.then(() => setExternalLiked(fields, want));
      likes.current = task.catch(() => {});
      let outcome: SaveOutcome;
      try {
        const result = await task;
        outcome = result.status === "ok" ? (result.saved ? "saved" : "removed") : result.status;
      } catch {
        outcome = "error";
      }
      if (outcome === "signed-out" || outcome === "error") apply(!want);
      if (outcome === "signed-out") refresh();
      return outcome;
    },
    [liked, refresh],
  );

  const api: LibraryApi = { status, signedIn: data.signedIn, prefs: data.prefs, personalization: data.personalization, isSaved, toggleSaved, isLiked, toggleLiked, playlists: data.playlists, me: data.me, refresh };
  return (
    <LibraryContext value={api}>
      <NavigateContext value={onNavigate}>{children}</NavigateContext>
    </LibraryContext>
  );
}

const NavigateContext = createContext<(path: string) => void>(() => {});

/**
 * Reports navigations to the provider. Separate, and rendered inside its own
 * Suspense boundary, because usePathname() suspends while prerendering pages
 * with dynamic segments; the rest of the layout must not wait for it.
 */
export function LibraryRouteWatcher() {
  const path = usePathname();
  const onNavigate = useContext(NavigateContext);
  useEffect(() => {
    onNavigate(path);
  }, [path, onNavigate]);
  return null;
}
