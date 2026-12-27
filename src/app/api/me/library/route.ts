import type { NextRequest } from "next/server";
import { DEFAULT_PREFS, getListener, getPrefs, type MusicPrefs } from "@/server/accounts";
import { getLiked, getPersonalization, getSavedIds, listPlaylists } from "@/server/library";
import { DEFAULT_HERO, type Personalization } from "@/lib/personalization";

/*
 * What the player needs to know about the visitor (Phase 4.2):
 *
 *   GET /api/me/library → { signedIn, savedIds, likedKeys, playlists, me, prefs, personalization }
 *
 * personalization (Phase 5.1): the listener's playlist song count and whether it reaches the
 * personalized hero threshold, derived from the database on every request.
 *
 * Signed out: { signedIn: false } with the default preferences. The answer is
 * the visitor's own, so it is never cached anywhere.
 */

export type MeLibrary = { signedIn: boolean; savedIds: string[]; /** Liked Spotify / YouTube songs (externalKey). */ likedKeys: string[];
  playlists: { id: string; name: string }[];
  me: { name: string | null; username: string | null; avatarUrl: string | null } | null;
  prefs: MusicPrefs; personalization: Personalization };

const headers = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" };
const signedOut = () => Response.json({ signedIn: false, savedIds: [], likedKeys: [], playlists: [], me: null, prefs: DEFAULT_PREFS, personalization: DEFAULT_HERO } satisfies MeLibrary, { headers });

export async function GET(request: NextRequest) {
  // No Supabase session cookie at all: answer without asking the Auth server.
  if (!request.cookies.getAll().some((c) => /^sb-.+-auth-token(\.\d+)?$/.test(c.name))) return signedOut();
  try {
    const listener = await getListener();
    if (!listener) return signedOut();
    // Everything at once (Phase 5.4): one round trip after the session check, not three in a row.
    const [{ prefs, me }, savedIds, liked, playlists, personalization] = await Promise.all([
      getPrefs(listener.db, listener.id),
      getSavedIds(listener.db),
      getLiked(listener.db),
      listPlaylists(listener.db).then((all) => all.map(({ id, name }) => ({ id, name }))),
      // A failed count must not take the library down: fall back to the default hero.
      getPersonalization(listener.db, listener.id).catch((error) => {
        console.error("[me/library] personalization", error);
        return DEFAULT_HERO;
      }),
    ]);
    return Response.json({ signedIn: true, savedIds, likedKeys: liked?.keys ?? [], playlists, me, prefs, personalization } satisfies MeLibrary, { headers });
  } catch (error) {
    console.error("[me/library]", error);
    return Response.json({ error: "Your library is unavailable right now." }, { status: 503, headers });
  }
}
