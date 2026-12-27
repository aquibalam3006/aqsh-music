"use client";

import Link from "next/link";
import { useEffect } from "react";

/**
 * A page that failed to render (Phase 5.4), inside the site layout like the 404 page: the header and
 * the music player stay, so playback isn't interrupted. "Try again" re-renders the page.
 */
export default function SiteError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <main className="grid min-h-dvh place-items-center px-(--gutter) pb-(--player-h)">
      <div className="grid gap-[0.4em] text-center" role="alert">
        <h1 className="font-serif text-3xl">Something went wrong</h1>
        <p className="text-muted">This page couldn&apos;t load just now. Your music keeps playing.</p>
        <p className="mt-[1.2em] flex justify-center gap-[2em]">
          <button type="button" className="edge-link" onClick={() => retry()}>
            Try again
          </button>
          <Link href="/" className="edge-link">
            Back to home
          </Link>
        </p>
      </div>
    </main>
  );
}
