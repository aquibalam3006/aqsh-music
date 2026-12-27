import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AccountShell, FormSkeleton, Notice } from "@/components/account/AccountShell";
import { TopTracks } from "@/components/profile/ProfileControls";
import { ArtistTiles, PeopleTiles, PlaylistTiles, ProfileHero, ProfileSection } from "@/components/profile/ProfileView";
import { requireAccount } from "@/server/accounts";
import { getFavourites } from "@/server/library";
import { listPublishedSongs } from "@/server/music/catalogue";
import { toPlayerTrack } from "@/server/music/player-tracks";
import { getFollowCounts, getPeople, getPlaylistCards, getTop } from "@/server/people";

export const metadata: Metadata = { title: "Profile", robots: { index: false } };

const NOTICES: Record<string, string> = {
  welcome: "Your email is confirmed. Welcome to AQSH.",
  "password-changed": "Your password has been changed. Other devices have been signed out.",
  "password-reset": "Your new password is set. Other devices have been signed out.",
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The listener's own profile: what they play most, their playlists, and whom they follow. */
async function Profile({ searchParams }: { searchParams: PageProps<"/account">["searchParams"] }) {
  const { account, db } = await requireAccount("/account");
  const [{ notice }, top, playlists, counts, followers, following, favourites, songs] = await Promise.all([
    searchParams,
    getTop(db),
    getPlaylistCards(db),
    getFollowCounts(db),
    getPeople(db, account.id, "followers"),
    getPeople(db, account.id, "following"),
    getFavourites(db),
    listPublishedSongs({ limit: 200 }).catch(() => []),
  ]);
  const message = typeof notice === "string" ? NOTICES[notice] : undefined;
  const artists = favourites.artists.map((id) => {
    const song = songs.find((s) => s.artist.name === favourites.names[`artist:${id}`]);
    return { name: favourites.names[`artist:${id}`] ?? "Unknown", artworkUrl: song ? toPlayerTrack(song).artworkUrl : null };
  });
  const followingTotal = counts.following + artists.length;
  return (
    <>
      {message && <Notice>{message}</Notice>}
      {(!account.displayName || !account.username) && (
        <Notice>
          Choose your own {!account.displayName && !account.username ? "name and username" : account.username ? "name" : "username"} for this page:{" "}
          <Link href="/account/details" className="account-link">
            Set it now
          </Link>
        </Notice>
      )}
      <ProfileHero
        name={account.displayName ?? account.username ?? "New listener"}
        avatarUrl={account.avatarUrl}
        label={account.isPublic ? "Public profile" : "Profile · only visible to you"}
        meta={
          <>
            {account.username && <span data-username="">@{account.username} • </span>}
            {plural(playlists.length, "playlist", "playlists")} • {plural(counts.followers, "follower", "followers")} • {followingTotal} following
          </>
        }
      >
        <Link href="/account/details" className="account-btn">
          Edit profile
        </Link>
        <Link href="/account/library" className="account-btn">
          Saved songs
        </Link>
        <Link href="/account/discover?in=people" className="account-btn">
          Find people
        </Link>
      </ProfileHero>

      {top.tracks.length === 0 ? (
        <ProfileSection id="top" title="Top songs this month" note="Only visible to you">
          <p className="account-intro">
            Play some music and your top artists and songs will show up here.{" "}
            <Link href="/account/discover" className="account-link">
              Search for a song
            </Link>
          </p>
        </ProfileSection>
      ) : (
        <>
          <ProfileSection id="top-artists" title="Top artists this month" note="Only visible to you">
            <ArtistTiles artists={top.artists} />
          </ProfileSection>
          <ProfileSection id="top-tracks" title="Top tracks this month" note="Only visible to you">
            <TopTracks tracks={top.tracks.map((t) => t.track)} />
          </ProfileSection>
        </>
      )}

      <ProfileSection id="playlists" title="Playlists" more="/account/playlists">
        {playlists.length === 0 ? <p className="account-intro">No playlists yet. The plus on any song makes one.</p> : <PlaylistTiles playlists={playlists.slice(0, 12)} base="/account/playlists" />}
      </ProfileSection>

      {counts.followers > 0 && (
        <ProfileSection id="followers" title="Followers">
          {followers.length > 0 && <PeopleTiles people={followers} />}
          {counts.followers > followers.length && <p className="account-intro">{plural(counts.followers - followers.length, "follower keeps", "followers keep")} their profile private.</p>}
        </ProfileSection>
      )}

      <ProfileSection id="following" title="Following" more="/account/preferences">
        {followingTotal === 0 ? (
          <p className="account-intro">
            Follow people from their profile, and pick artists under{" "}
            <Link href="/account/preferences" className="account-link">
              Favourites
            </Link>
            .
          </p>
        ) : (
          <>
            {artists.length > 0 && <ArtistTiles artists={artists} />}
            {following.length > 0 && <PeopleTiles people={following} />}
          </>
        )}
      </ProfileSection>
    </>
  );
}

export default function AccountPage({ searchParams }: PageProps<"/account">) {
  return (
    <AccountShell wide className="profile-page">
      <Suspense fallback={<FormSkeleton fields={4} />}>
        <Profile searchParams={searchParams} />
      </Suspense>
    </AccountShell>
  );
}
