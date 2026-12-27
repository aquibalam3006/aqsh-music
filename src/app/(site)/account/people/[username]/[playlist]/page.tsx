import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AccountShell, FormSkeleton } from "@/components/account/AccountShell";
import { PlaylistView } from "@/components/account/PlaylistEditor";
import { isUuid } from "@/lib/profile-validation";
import { requireAccount } from "@/server/accounts";
import { getPublicPlaylist, getPublicProfile } from "@/server/people";

export const metadata: Metadata = { title: "Playlist", robots: { index: false } };

async function View({ params }: { params: PageProps<"/account/people/[username]/[playlist]">["params"] }) {
  const { username, playlist: id } = await params;
  const { db } = await requireAccount(`/account/people/${encodeURIComponent(username)}`);
  const profile = await getPublicProfile(db, username);
  const playlist = profile && isUuid(id) ? await getPublicPlaylist(db, profile.id, id) : null;
  if (!profile || !playlist) notFound();
  return (
    <>
      <div className="account-head">
        <h1 className="account-title">{playlist.name}</h1>
        <p className="account-intro">
          By{" "}
          <Link href={`/account/people/${profile.username}`} className="account-link">
            {profile.name}
          </Link>
        </p>
      </div>
      <PlaylistView entries={playlist.entries} />
    </>
  );
}

export default function PublicPlaylistPage({ params }: PageProps<"/account/people/[username]/[playlist]">) {
  return (
    <AccountShell wide>
      <Suspense fallback={<FormSkeleton fields={4} />}>
        <View params={params} />
      </Suspense>
    </AccountShell>
  );
}
