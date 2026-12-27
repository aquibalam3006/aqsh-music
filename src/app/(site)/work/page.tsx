import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { SongGrid } from "@/components/pages/SongGrid";
import "@/components/pages/pages.css";
import { listPublishedSongs } from "@/server/music/catalogue";
import { toPlayerTrack } from "@/server/music/player-tracks";

export const metadata: Metadata = { title: "Work · AQSH", description: "Every song on AQSH, ready to play." };

async function Songs() {
  await connection();
  const songs = await listPublishedSongs({ limit: 200 }).catch((error) => {
    console.error("[work]", error);
    return null;
  });
  if (!songs) return <p role="alert">The songs can’t be loaded right now. Refresh the page in a moment.</p>;
  return <SongGrid tracks={songs.filter((s) => s.hasAudio).map(toPlayerTrack)} />;
}

export default function WorkPage() {
  return (
    <main className="site-page">
      <div>
        <h1 className="site-page-title">The music</h1>
        <p className="site-page-lead">Everything released here, newest first. Pick a cover and let it play.</p>
      </div>
      <Suspense fallback={<p className="text-muted" aria-busy="true">Loading songs…</p>}>
        <Songs />
      </Suspense>
    </main>
  );
}
