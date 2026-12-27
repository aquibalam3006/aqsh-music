import type { Metadata } from "next";
import { Suspense } from "react";
import { AccountShell, FormSkeleton } from "@/components/account/AccountShell";
import Link from "next/link";
import { SongList } from "@/components/account/LibraryLists";
import { requireAccount } from "@/server/accounts";
import { getLiked, getSavedSongs } from "@/server/library";

export const metadata: Metadata = { title: "Library", robots: { index: false } };

async function Library() {
  const { db } = await requireAccount("/account/library");
  const [saved, liked] = await Promise.all([getSavedSongs(db), getLiked(db)]);
  return (
    <>
      <section className="account-section" aria-labelledby="saved-h">
        <h2 id="saved-h" className="account-section-title">
          Saved songs
        </h2>
        <SongList
          rows={saved.map((s) => ({ id: s.id, track: s.track }))}
          empty="Nothing saved yet. Press the heart in the player to save the song that's playing."
        />
      </section>

      {liked && liked.keys.length > 0 && (
        <section className="account-section" aria-labelledby="liked-h">
          <h2 id="liked-h" className="account-section-title">
            Saved from Spotify and YouTube
          </h2>
          <p className="account-intro">
            <Link href={`/account/playlists/${liked.id}`} className="account-link">
              Liked songs
            </Link>{" "}
            · {liked.keys.length} {liked.keys.length === 1 ? "song" : "songs"}
          </p>
        </section>
      )}

      <p className="account-intro">
        Your playlists have their own page:{" "}
        <Link href="/account/playlists" className="account-link">
          Playlists
        </Link>
        .
      </p>
    </>
  );
}

export default function LibraryPage() {
  return (
    <AccountShell title="Library" wide>
      <Suspense fallback={<FormSkeleton fields={4} />}>
        <Library />
      </Suspense>
    </AccountShell>
  );
}
