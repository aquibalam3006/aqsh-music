import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AccountShell, FormSkeleton } from "@/components/account/AccountShell";
import { PlaylistSettings } from "@/components/account/LibraryLists";
import { PlaylistEditor } from "@/components/account/PlaylistEditor";
import { PlaylistVisibility } from "@/components/profile/ProfileControls";
import { isUuid } from "@/lib/profile-validation";
import { requireAccount } from "@/server/accounts";
import { getPlaylist } from "@/server/library";

export const metadata: Metadata = { title: "Playlist", robots: { index: false } };

async function PlaylistView({ params }: { params: PageProps<"/account/playlists/[id]">["params"] }) {
  const { id } = await params;
  const { account, db } = await requireAccount(`/account/playlists/${encodeURIComponent(id)}`);
  // Someone else's playlist looks exactly like one that doesn't exist (RLS hides it).
  const playlist = isUuid(id) ? await getPlaylist(db, id) : null;
  if (!playlist) notFound();
  return (
    <>
      <h2 className="playlist-name" data-playlist-name="">
        {playlist.name}
      </h2>
      <section className="account-section" aria-label="Songs">
        {playlist.entries.length === 0 ? (
          <p className="account-intro">No songs yet.</p>
        ) : (
          <PlaylistEditor playlistId={playlist.id} entries={playlist.entries} />
        )}
        <p className="field-hint playlist-add-hint">
          Add uploads from your{" "}
          <Link href="/account/library" className="account-link">
            saved songs
          </Link>
          , or find uploads, Spotify tracks and YouTube videos in{" "}
          <Link href="/account/discover" className="account-link">
            Search
          </Link>
          .
        </p>
      </section>
      <section className="account-section" aria-labelledby="playlist-settings-h">
        <h2 id="playlist-settings-h" className="account-section-title">
          Edit playlist
        </h2>
        <PlaylistVisibility id={playlist.id} isPublic={playlist.isPublic} profilePublic={account.isPublic} />
        <PlaylistSettings id={playlist.id} name={playlist.name} />
      </section>
    </>
  );
}

export default function PlaylistPage({ params }: PageProps<"/account/playlists/[id]">) {
  return (
    <AccountShell
      title="Playlist"
      intro={
        <Link href="/account/playlists" className="account-link account-link-muted">
          ← All playlists
        </Link>
      }
      wide
    >
      <Suspense fallback={<FormSkeleton fields={3} />}>
        <PlaylistView params={params} />
      </Suspense>
    </AccountShell>
  );
}
