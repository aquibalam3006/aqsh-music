import type { Metadata } from "next";
import { Suspense } from "react";
import { AccountShell, FormSkeleton, Notice } from "@/components/account/AccountShell";
import { CreatePlaylistForm, PlaylistList } from "@/components/account/LibraryLists";
import { requireAccount } from "@/server/accounts";
import { listPlaylists } from "@/server/library";

export const metadata: Metadata = { title: "Playlists", robots: { index: false } };

const NOTICES: Record<string, string> = { "playlist-deleted": "The playlist is deleted." };

/** The listener's playlists (Phase 4.4): open one to play, shuffle, reorder or edit it. */
async function Playlists({ searchParams }: { searchParams: PageProps<"/account/playlists">["searchParams"] }) {
  const { db } = await requireAccount("/account/playlists");
  const [{ notice }, playlists] = await Promise.all([searchParams, listPlaylists(db)]);
  const message = typeof notice === "string" ? NOTICES[notice] : undefined;
  return (
    <>
      {message && <Notice>{message}</Notice>}
      <section className="account-section" id="playlists" aria-labelledby="playlists-h">
        <h2 id="playlists-h" className="account-section-title">
          Your playlists
        </h2>
        <PlaylistList playlists={playlists} />
      </section>
      <section className="account-section" aria-label="New playlist">
        <CreatePlaylistForm />
      </section>
    </>
  );
}

export default function PlaylistsPage({ searchParams }: PageProps<"/account/playlists">) {
  return (
    <AccountShell title="Playlists" wide>
      <Suspense fallback={<FormSkeleton fields={3} />}>
        <Playlists searchParams={searchParams} />
      </Suspense>
    </AccountShell>
  );
}
