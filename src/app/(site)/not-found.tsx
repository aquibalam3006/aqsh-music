import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Not found" };

/** 404 inside the site layout: header and music player stay, so playback isn't interrupted. */
export default function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center px-(--gutter) pb-(--player-h)">
      <div className="grid gap-[0.4em] text-center">
        <h1 className="font-serif text-3xl">Nothing here yet</h1>
        <p className="text-muted">This page doesn&apos;t exist, or isn&apos;t ready.</p>
        <p className="mt-[1.2em]">
          <Link href="/" className="edge-link">
            Back to home
          </Link>
        </p>
      </div>
    </main>
  );
}
