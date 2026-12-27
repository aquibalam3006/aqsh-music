import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { Suspense } from "react";
import { requireAdmin } from "@/server/auth";
import { libraryStats, listArtists, listGenres, listLibrary, listMoods, type LibraryFilter } from "@/server/music/admin";
import { FeatureStar } from "../_components/FeaturedPanel";
import { LoadError, PageHead, Skeleton, loadOrError } from "../_components/PageHead";
import { StatusBadge } from "../_components/StatusBadge";

export const metadata: Metadata = { title: "Library" };

type Search = Awaited<PageProps<"/admin">["searchParams"]>;
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : Array.isArray(v) ? v[0] : undefined) ?? "";

const STATUSES = ["published", "scheduled", "draft", "archived"] as const;
const SORTS = { updated: "Recently edited", title: "Title A–Z", published: "Recently published" } as const;

function toFilter(sp: Search): LibraryFilter {
  const status = one(sp.status);
  const sort = one(sp.sort);
  return {
    q: one(sp.q) || undefined,
    status: (STATUSES as readonly string[]).includes(status) ? (status as LibraryFilter["status"]) : undefined,
    genre: one(sp.genre) || undefined,
    mood: one(sp.mood) || undefined,
    artistId: one(sp.artist) || undefined,
    albumId: one(sp.album) || undefined,
    featured: one(sp.featured) === "1" ? true : undefined,
    sort: sort in SORTS ? (sort as LibraryFilter["sort"]) : "updated",
  };
}

const FORMAT: Record<string, string> = {
  "audio/mpeg": "MP3", "audio/wav": "WAV", "audio/mp4": "M4A", "audio/aac": "AAC", "audio/ogg": "OGG", "audio/webm": "WebM", "audio/flac": "FLAC",
};
const length = (ms: number | null) => (ms == null ? "" : `${Math.floor(ms / 60000)}:${String(Math.round((ms % 60000) / 1000)).padStart(2, "0")}`);
const mb = (bytes: number | null) => (bytes == null ? "" : `${(bytes / 1048576).toFixed(1)} MB`);

const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—");

async function Library({ searchParams }: { searchParams: PageProps<"/admin">["searchParams"] }) {
  const { db } = await requireAdmin();
  const sp = await searchParams;
  const filter = toFilter(sp);
  const filtering = Boolean(filter.q || filter.status || filter.genre || filter.mood || filter.artistId || filter.albumId || filter.featured);
  const res = await loadOrError(() =>
    Promise.all([listLibrary(db, filter), libraryStats(db), listGenres(db), listMoods(db), listArtists(db)]),
  );
  const deleted = one(sp.deleted);

  if (!res.ok) return <LoadError message={res.message} />;
  const [songs, stats, genres, moods, artists] = res.data;

  return (
    <>
      {deleted && (
        <div className="admin-msg ok mb-4" role="status">
          Deleted “{deleted}”.
        </div>
      )}
      <div className="admin-stats">
        <div className="admin-stat"><b>{stats.total}</b> songs</div>
        <div className="admin-stat"><b>{stats.published}</b> published</div>
        <div className="admin-stat"><b>{stats.scheduled}</b> scheduled</div>
        <div className="admin-stat"><b>{stats.drafts}</b> drafts</div>
        <div className="admin-stat"><b>{stats.featured}</b> featured</div>
        <div className="admin-stat"><b>{stats.missingAudio}</b> without audio</div>
      </div>

      <Form action="/admin" className="admin-filters" role="search" aria-label="Filter songs">
        {filter.albumId && <input type="hidden" name="album" value={filter.albumId} />}
        <label className="admin-field">
          <span>Search</span>
          <input className="admin-input" type="search" name="q" defaultValue={filter.q} placeholder="Title or slug" />
        </label>
        <label className="admin-field">
          <span>Status</span>
          <select className="admin-select" name="status" defaultValue={filter.status ?? ""}>
            <option value="">Any</option>
            {STATUSES.map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
          </select>
        </label>
        <label className="admin-field">
          <span>Artist</span>
          <select className="admin-select" name="artist" defaultValue={filter.artistId ?? ""}>
            <option value="">Any</option>
            {artists.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        <label className="admin-field">
          <span>Genre</span>
          <select className="admin-select" name="genre" defaultValue={filter.genre ?? ""}>
            <option value="">Any</option>
            {genres.map((g) => <option key={g.slug} value={g.slug}>{g.name}</option>)}
          </select>
        </label>
        <label className="admin-field">
          <span>Mood</span>
          <select className="admin-select" name="mood" defaultValue={filter.mood ?? ""}>
            <option value="">Any</option>
            {moods.map((m) => <option key={m.slug} value={m.slug}>{m.name}</option>)}
          </select>
        </label>
        <label className="admin-field">
          <span>Sort</span>
          <select className="admin-select" name="sort" defaultValue={filter.sort}>
            {Object.entries(SORTS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </label>
        <label className="admin-check">
          <input type="checkbox" name="featured" value="1" defaultChecked={filter.featured} /> Featured only
        </label>
        <div className="admin-actions">
          <button type="submit" className="admin-btn primary">Apply</button>
          {filtering && <Link href="/admin" className="admin-btn ghost">Clear</Link>}
        </div>
      </Form>

      {songs.length === 0 ? (
        <div className="admin-empty">
          {filtering ? "No songs match these filters." : <>No songs yet. <Link href="/admin/songs/new" className="underline">Add the first one</Link>.</>}
        </div>
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <caption className="sr-only-admin">{songs.length} songs</caption>
            <thead>
              <tr>
                <th scope="col"><span className="sr-only-admin">Artwork</span></th>
                <th scope="col">Title</th>
                <th scope="col">Status</th>
                <th scope="col">Audio</th>
                <th scope="col">Tags</th>
                <th scope="col">Updated</th>
                <th scope="col"><span className="sr-only-admin">Featured</span></th>
              </tr>
            </thead>
            <tbody>
              {songs.map((s) => (
                <tr key={s.id}>
                  <td>
                    {s.artworkUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- storage URLs, small admin thumbnails
                      <img className="admin-thumb" src={s.artworkUrl} alt="" width={40} height={40} loading="lazy" />
                    ) : (
                      <span className="admin-thumb" aria-hidden="true" />
                    )}
                  </td>
                  <td className="title">
                    <Link href={`/admin/songs/${s.id}`}>{s.title}</Link>
                    <div className="sub">
                      {s.artist?.name ?? "Unknown artist"}
                      {s.album && <> · {s.album.title}</>}
                    </div>
                  </td>
                  <td>
                    <div className="admin-tags">
                      <StatusBadge status={s.status} scheduled={s.scheduled} />
                      {!s.hasAudio && <span className="admin-badge warn">No audio</span>}
                    </div>
                  </td>
                  <td className="sub">
                    {s.hasAudio ? (
                      <>
                        {[s.audioType ? (FORMAT[s.audioType] ?? s.audioType) : "", length(s.durationMs)].filter(Boolean).join(" · ")}
                        <div>{mb(s.audioSize)}</div>
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="sub">{[...s.genres, ...s.moods].join(", ") || "—"}</td>
                  <td className="sub">{date(s.updatedAt)}</td>
                  <td>
                    <FeatureStar songId={s.id} featured={s.isFeatured} title={s.title} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export default function LibraryPage({ searchParams }: PageProps<"/admin">) {
  return (
    <>
      <PageHead title="Music library" sub="Every song, published or not.">
        <Link href="/admin/songs/new" className="admin-btn primary">New song</Link>
      </PageHead>
      <Suspense fallback={<Skeleton height={420} />}>
        <Library searchParams={searchParams} />
      </Suspense>
    </>
  );
}
