import type { Metadata } from "next";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Suspense, type ReactNode } from "react";
import { AccountShell, FormSkeleton, Notice } from "@/components/account/AccountShell";
import { DiscoverChips } from "@/components/discover/DiscoverForm";
import { Results, type Result } from "@/components/discover/DiscoverResults";
import { RecentlyPlayed } from "@/components/discover/RecentlyPlayed";
import { SearchBox, SearchState } from "@/components/discover/SearchBox";
import type { PlayerTrack } from "@/components/player/queue";
import { PeopleTiles } from "@/components/profile/ProfileView";
import { requireAccount } from "@/server/accounts";
import { spotifyConfigured, searchSpotify } from "@/server/external/spotify";
import { normaliseQuery, QUERY_MAX, toQueueTrack, type ExternalSource, type ExternalTrack, type SearchOutcome } from "@/server/external/types";
import { searchYouTube, youtubeConfigured } from "@/server/external/youtube";
import { searchPublishedSongs } from "@/server/music/catalogue";
import { toPlayerTrack } from "@/server/music/player-tracks";
import { searchPeople } from "@/server/people";
import "@/components/discover/discover.css";

export const metadata: Metadata = { title: "Search", robots: { index: false } };

/*
 * Search (Phase 4.3): songs uploaded to AQSH, Spotify, YouTube, and people
 * with a public profile. Searching runs on the server; the browser never sees
 * an API key or token.
 */

const SCOPES = ["all", "aqsh", "youtube", "spotify", "people"] as const;
type Scope = (typeof SCOPES)[number];

type Params = PageProps<"/account/discover">["searchParams"];

async function read(searchParams: Params) {
  const p = await searchParams;
  const raw = typeof p.q === "string" ? p.q : "";
  const scope: Scope = SCOPES.includes(p.in as Scope) ? (p.in as Scope) : "all";
  return { raw, q: normaliseQuery(raw), scope, tooLong: raw.trim().length > QUERY_MAX };
}

async function Form({ searchParams }: { searchParams: Params }) {
  const [{ account }, { raw, scope }] = await Promise.all([requireAccount("/account/discover"), read(searchParams)]);
  // Services that aren't set up on this site have no filter (read per request, so adding keys takes effect on restart).
  const hide = [!spotifyConfigured() && scope !== "spotify" && "spotify", !youtubeConfigured() && scope !== "youtube" && "youtube"].filter((x) => typeof x === "string");
  return (
    <>
      <SearchState q={raw} scope={scope} owner={account.id} />
      <DiscoverChips q={raw} scope={scope} hide={hide} />
    </>
  );
}

async function Found({ searchParams }: { searchParams: Params }) {
  const { account, db } = await requireAccount("/account/discover");
  const { q, scope, tooLong } = await read(searchParams);
  if (tooLong) return <Notice tone="error">Keep the search under {QUERY_MAX} characters.</Notice>;
  if (!q)
    return (
      <RecentlyPlayed owner={account.id}>
        <p className="account-intro">Search for a song, an artist, or people on AQSH. Press a song to play it, the heart to save it, the plus to add it to a playlist.</p>
      </RecentlyPlayed>
    );
  const show = (s: Scope, ready = true) => scope === s || (scope === "all" && ready);
  // The best match is shown large, once: an AQSH song if one matches, else YouTube's first (full songs without signing in), else Spotify's.
  const local = show("aqsh") ? searchPublishedSongs(q, 10).then((songs) => songs.filter((s) => s.hasAudio).map(toPlayerTrack)) : Promise.resolve([]);
  const localEmpty = local.then((t) => t.length === 0, () => true);
  const youtube = show("youtube", youtubeConfigured()) ? searchYouTube(q, account.id) : null;
  const spotifyTop = localEmpty.then(async (empty) => empty && (!youtube || (await youtube.then((o) => o.status !== "ok" || o.tracks.length === 0))));
  return (
    // Keyed by the search, so a new search shows its sections loading instead of the old results.
    <div key={`${scope}:${q}`} className="discover-results" data-query={q}>
      {show("aqsh") && (
        <Suspense fallback={scope === "aqsh" ? <SectionLoading title="On AQSH" source="aqsh" /> : null}>
          <Local owner={account.id} tracks={local} alone={scope === "aqsh"} />
        </Suspense>
      )}
      {youtube && (
        <Suspense fallback={<SectionLoading title="YouTube" source="youtube" />}>
          <External owner={account.id} source="youtube" outcome={youtube} top={localEmpty} />
        </Suspense>
      )}
      {show("spotify", spotifyConfigured()) && (
        <Suspense fallback={<SectionLoading title="Spotify" source="spotify" />}>
          <External owner={account.id} source="spotify" outcome={searchSpotify(q, account.id)} top={spotifyTop} />
        </Suspense>
      )}
      {show("people") && (
        <Suspense fallback={null}>
          <People db={db} q={q} alone={scope === "people"} />
        </Suspense>
      )}
    </div>
  );
}

function Section({ title, source, children }: { title: string; source: string; children: ReactNode }) {
  return (
    <section className="discover-section" data-source={source} aria-labelledby={`${source}-h`}>
      <h2 id={`${source}-h`}>{title}</h2>
      {children}
    </section>
  );
}

function SectionLoading({ title, source }: { title: string; source: string }) {
  return (
    <section className="discover-section" data-source={source} aria-busy="true" aria-label={`${title}: searching`}>
      <h2>{title}</h2>
      <FormSkeleton fields={2} />
    </section>
  );
}

async function Local({ owner, tracks, alone }: { owner: string; tracks: Promise<PlayerTrack[]>; alone: boolean }) {
  let rows;
  try {
    rows = await tracks;
  } catch (error) {
    console.error("[discover] catalogue:", error);
    return (
      <Section title="On AQSH" source="aqsh">
        <Notice tone="error">The site&apos;s own songs couldn&apos;t be searched right now.</Notice>
      </Section>
    );
  }
  if (rows.length === 0) return alone ? <p className="account-intro">No uploaded songs match.</p> : null;
  return (
    <Section title="On AQSH" source="aqsh">
      <Results owner={owner} results={rows.map((track) => ({ track }))} top />
    </Section>
  );
}

const LABEL: Record<ExternalSource, string> = { spotify: "Spotify", youtube: "YouTube" };

async function External({ owner, source, outcome, top }: { owner: string; source: ExternalSource; outcome: Promise<SearchOutcome>; top: Promise<boolean> }) {
  const [result, first] = await Promise.all([outcome, top]);
  return (
    <Section title={LABEL[source]} source={source}>
      {result.status === "error" ? (
        <p className="account-msg" data-tone="error" role="status" data-error-kind={result.kind}>
          {result.message}
        </p>
      ) : result.tracks.length === 0 ? (
        <p className="account-intro">No results on {LABEL[source]}.</p>
      ) : (
        <>
          <Results owner={owner} results={result.tracks.map(toResult)} top={first} />
          <p className="field-hint">
            {source === "spotify"
              ? "From Spotify. Signed in to Spotify in this browser, you hear full songs; otherwise a preview of up to 30 seconds."
              : "From YouTube. Videos play in YouTube's own player; some can only be watched on YouTube."}
          </p>
        </>
      )}
    </Section>
  );
}

function toResult(t: ExternalTrack): Result {
  const track = toQueueTrack(t);
  return {
    track,
    sub: [track.artist, track.album].filter(Boolean).join(" · "),
    blocked: t.playable ? undefined : "Not available here.",
  };
}

async function People({ db, q, alone }: { db: SupabaseClient; q: string; alone: boolean }) {
  const people = await searchPeople(db, q).catch((error) => (console.error("[discover] people:", error), []));
  if (people.length === 0) return alone ? <p className="account-intro">Nobody with a public profile matches. Profiles are private until their owner makes them public.</p> : null;
  return (
    <Section title="People" source="people">
      <PeopleTiles people={people} />
    </Section>
  );
}

export default function DiscoverPage({ searchParams }: PageProps<"/account/discover">) {
  return (
    <AccountShell title="Search" wide>
      <SearchBox>
        <Suspense fallback={<DiscoverChips q="" scope="all" />}>
          <Form searchParams={searchParams} />
        </Suspense>
      </SearchBox>
      <Suspense fallback={<FormSkeleton fields={3} />}>
        <Found searchParams={searchParams} />
      </Suspense>
    </AccountShell>
  );
}
