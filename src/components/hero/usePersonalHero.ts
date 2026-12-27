"use client";

import { useEffect, useState } from "react";
import type { HeroAnswer } from "@/server/hero";
import type { PersonalHero } from "@/lib/taste";
import { useLibrary } from "@/components/player/LibraryProvider";

/**
 * The listener's personal hero (Phase 5.2), or null for the default hero.
 *
 * The landing page is static and the same for everyone; this asks /api/me/hero only once the
 * library (Phase 5.1) says the listener is eligible, so guests never send the request. Signing
 * out (or dropping under the threshold) goes back to the default hero on the next library answer.
 */
export function usePersonalHero(expectedLength: number): PersonalHero | null {
  const { personalization, signedIn } = useLibrary();
  const eligible = signedIn && personalization.eligible;
  // Ask again whenever the song count changes: songs added or removed can change the taste too.
  const key = eligible ? personalization.songs : null;
  const [answer, setAnswer] = useState<{ key: number; hero: PersonalHero | null } | null>(null);

  useEffect(() => {
    if (key === null) return;
    const controller = new AbortController();
    fetch("/api/me/hero", { cache: "no-store", signal: controller.signal })
      .then((r) => (r.ok ? (r.json() as Promise<HeroAnswer>) : null))
      .then((a) => {
        const hero = a?.kind === "personal" && a.hero.artworks.length === expectedLength ? a.hero : null;
        setAnswer({ key, hero });
      })
      .catch(() => {
        // Keep the default hero.
      });
    return () => controller.abort();
  }, [key, expectedLength]);

  if (!eligible) return null;
  return answer?.hero ?? null;
}
