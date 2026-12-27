import "server-only";
import { DEFAULT_HERO, type Personalization } from "@/lib/personalization";
import { getAccount } from "./accounts";
import { getPersonalization } from "./library";

/**
 * Which hero the current visitor gets (Phase 5.1): guests, new listeners and listeners with fewer
 * than 20 playlist songs get the default hero. Reads the session cookie, so call it only from
 * dynamic code (a route handler, a Server Action or a Suspense-wrapped server component).
 * Any failure falls back to the default hero.
 */
export async function getHeroPersonalization(): Promise<Personalization> {
  try {
    const session = await getAccount();
    if (!session) return DEFAULT_HERO;
    return await getPersonalization(session.db, session.account.id);
  } catch (error) {
    console.error("[personalization]", error);
    return DEFAULT_HERO;
  }
}
