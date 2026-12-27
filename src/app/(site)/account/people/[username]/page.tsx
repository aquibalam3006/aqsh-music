import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AccountShell, FormSkeleton } from "@/components/account/AccountShell";
import { FollowButton } from "@/components/profile/ProfileControls";
import { PeopleTiles, PlaylistTiles, ProfileHero, ProfileSection } from "@/components/profile/ProfileView";
import { requireAccount } from "@/server/accounts";
import { getPeople, getPublicPlaylists, getPublicProfile } from "@/server/people";

export const metadata: Metadata = { title: "Profile", robots: { index: false } };

/** Another listener's public profile. A private one looks exactly like one that doesn't exist. */
async function PersonProfile({ params }: { params: PageProps<"/account/people/[username]">["params"] }) {
  const { username } = await params;
  const { account, db } = await requireAccount(`/account/people/${encodeURIComponent(username)}`);
  const profile = await getPublicProfile(db, username);
  if (!profile) notFound();
  const [playlists, followers, following] = await Promise.all([getPublicPlaylists(db, profile.id), getPeople(db, profile.id, "followers"), getPeople(db, profile.id, "following")]);
  return (
    <>
      <ProfileHero
        name={profile.name}
        avatarUrl={profile.avatarUrl}
        label="Profile"
        meta={
          <>
            @{profile.username} • {playlists.length} public {playlists.length === 1 ? "playlist" : "playlists"} • {profile.followers} {profile.followers === 1 ? "follower" : "followers"} • {profile.following} following
          </>
        }
      >
        {profile.id === account.id ? (
          <Link href="/account/details" className="account-btn">
            Edit profile
          </Link>
        ) : (
          <FollowButton key={String(profile.isFollowing)} userId={profile.id} name={profile.name} following={profile.isFollowing} />
        )}
      </ProfileHero>
      <ProfileSection id="playlists" title="Public playlists">
        {playlists.length === 0 ? <p className="account-intro">No public playlists.</p> : <PlaylistTiles playlists={playlists} base={`/account/people/${profile.username}`} />}
      </ProfileSection>
      {followers.length > 0 && (
        <ProfileSection id="followers" title="Followers">
          <PeopleTiles people={followers} />
        </ProfileSection>
      )}
      {following.length > 0 && (
        <ProfileSection id="following" title="Following">
          <PeopleTiles people={following} />
        </ProfileSection>
      )}
    </>
  );
}

export default function PersonPage({ params }: PageProps<"/account/people/[username]">) {
  return (
    <AccountShell wide className="profile-page">
      <Suspense fallback={<FormSkeleton fields={4} />}>
        <PersonProfile params={params} />
      </Suspense>
    </AccountShell>
  );
}
