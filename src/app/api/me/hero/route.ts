import type { NextRequest } from "next/server";
import { getHeroAnswer, type HeroAnswer } from "@/server/hero";

/*
 * The landing hero for the visitor (Phase 5.2):
 *
 *   GET /api/me/hero → HeroAnswer (see src/server/hero.ts)
 *
 * The landing page itself stays static and identical for everyone; the hero asks this route only
 * once the library says the listener is eligible, and swaps in the personal artwork and atmosphere.
 * The answer is the visitor's own, so it is never cached anywhere.
 */

const headers = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" };

export async function GET(request: NextRequest) {
  // No Supabase session cookie at all: the default hero, without asking the Auth server.
  if (!request.cookies.getAll().some((c) => /^sb-.+-auth-token(\.\d+)?$/.test(c.name))) {
    return Response.json({ kind: "default", reason: "guest", personalization: null } satisfies HeroAnswer, { headers });
  }
  return Response.json(await getHeroAnswer(), { headers });
}
