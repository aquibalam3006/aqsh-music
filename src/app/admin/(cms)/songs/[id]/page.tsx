import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireAdmin } from "@/server/auth";
import { isUuid } from "@/server/music/forms";
import { adminPreviewUrl, getSongForEditing, listAlbums, listArtists, listGenres, listMoods } from "@/server/music/admin";
import { deleteSong } from "../../../actions";
import { ArtworkUploader } from "../../../_components/ArtworkUploader";
import { AudioUploader } from "../../../_components/AudioUploader";
import { AutoFill } from "../../../_components/AutoFill";
import { DeleteDialog } from "../../../_components/DeleteDialog";
import { FeaturedPanel } from "../../../_components/FeaturedPanel";
import { LoadError, PageHead, Skeleton, loadOrError } from "../../../_components/PageHead";
import { PublishPanel } from "../../../_components/PublishPanel";
import { SongForm, type SongFormValues } from "../../../_components/SongForm";
import { StatusBadge } from "../../../_components/StatusBadge";

export const metadata: Metadata = { title: "Edit song" };

const mmss = (ms: number | null) => {
  if (ms == null) return "";
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

async function EditSong({ params, searchParams }: PageProps<"/admin/songs/[id]">) {
  const { db } = await requireAdmin();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const res = await loadOrError(async () => {
    const song = await getSongForEditing(db, id);
    if (!song) return null;
    const [artists, albums, genres, moods, previewUrl] = await Promise.all([
      listArtists(db), listAlbums(db), listGenres(db), listMoods(db), adminPreviewUrl(db, song.audio_path),
    ]);
    return { song, artists, albums, genres, moods, previewUrl };
  });
  if (!res.ok) return <LoadError message={res.message} />;
  if (!res.data) notFound();
  const { song, artists, albums, genres, moods, previewUrl } = res.data;
  const { created: createdParam, filled, at } = await searchParams;
  const created = createdParam === "1";

  const initial: SongFormValues = {
    title: song.title,
    slug: song.slug,
    artistId: song.artist_id,
    albumId: song.album_id ?? "",
    trackNumber: song.track_number?.toString() ?? "",
    discNumber: song.disc_number.toString(),
    duration: mmss(song.duration_ms),
    releaseDate: song.release_date ?? "",
    isrc: song.isrc ?? "",
    explicit: song.explicit,
    bpm: song.bpm?.toString() ?? "",
    musicalKey: song.musical_key ?? "",
    description: song.description ?? "",
    lyrics: song.lyrics ?? "",
    genres: song.genreSlugs,
    moods: song.moodSlugs,
    credits: song.credits,
  };
  const scheduled = song.status === "published" && !!song.published_at && new Date(song.published_at) > new Date();
  const isPublic = song.status === "published" && !scheduled;

  return (
    <>
      <PageHead title={song.title} sub={<StatusBadge status={song.status} scheduled={scheduled} />} crumbs={[{ href: "/admin", label: "Library" }]} />
      {created && (
        <div className="admin-msg ok mb-4" role="status">
          Song created as a draft. Add artwork and audio, then publish when it’s ready.
        </div>
      )}
      <div className="admin-cols">
        <div className="grid gap-4">
          {/* An audio upload sets the duration: remount then, so the form shows it and a later save
              doesn't write the old value back. Its own saves keep the form (and its message). */}
          <SongForm
            key={`duration-${song.duration_ms ?? "none"}-${typeof at === "string" ? at : ""}`}
            songId={song.id}
            initial={initial}
            artists={artists.map((a) => ({ id: a.id, name: a.name }))}
            albums={albums.map((a) => ({ id: a.id, title: a.title, artistName: a.artistName }))}
            genres={genres}
            moods={moods}
          />
          <AudioUploader
            songId={song.id}
            previewUrl={previewUrl}
            meta={{ type: song.audio_mime_type, size: song.audio_size_bytes, durationMs: song.duration_ms }}
          />
        </div>
        <aside>
          <PublishPanel songId={song.id} status={song.status} publishedAt={song.published_at} hasAudio={!!song.audio_path} />
          <AutoFill songId={song.id} audioUrl={previewUrl} hasArtwork={!!song.artwork_path} filled={typeof filled === "string" ? filled.slice(0, 200) : undefined} />
          <FeaturedPanel songId={song.id} featured={song.is_featured} order={song.featured_order} isPublic={isPublic} />
          <ArtworkUploader owner="songs" id={song.id} currentUrl={song.artworkUrl} label="Song artwork" />
          <div className="admin-panel grid gap-3">
            <h2>Danger zone</h2>
            <DeleteDialog
              action={deleteSong.bind(null, song.id)}
              slug={song.slug}
              what={`“${song.title}”`}
              consequences="The song, its genre/mood tags, credits, audio file and artwork are removed permanently."
              buttonLabel="Delete song…"
            />
          </div>
        </aside>
      </div>
    </>
  );
}

export default function EditSongPage(props: PageProps<"/admin/songs/[id]">) {
  return (
    <Suspense fallback={<Skeleton height={640} />}>
      <EditSong {...props} />
    </Suspense>
  );
}
