import type { Metadata } from "next";
import { Suspense } from "react";
import { requireAdmin } from "@/server/auth";
import { listAlbums, listArtists, listGenres, listMoods } from "@/server/music/admin";
import { LoadError, PageHead, Skeleton, loadOrError } from "../../../_components/PageHead";
import { SmartUpload } from "../../../_components/SmartUpload";
import { SongForm, emptySong } from "../../../_components/SongForm";

export const metadata: Metadata = { title: "New song" };

async function NewSong() {
  const { db } = await requireAdmin();
  const res = await loadOrError(() => Promise.all([listArtists(db), listAlbums(db), listGenres(db), listMoods(db)]));
  if (!res.ok) return <LoadError message={res.message} />;
  const [artists, albums, genres, moods] = res.data;
  return (
    <SongForm
      initial={emptySong}
      artists={artists.map((a) => ({ id: a.id, name: a.name }))}
      albums={albums.map((a) => ({ id: a.id, title: a.title, artistName: a.artistName }))}
      genres={genres}
      moods={moods}
    />
  );
}

export default function NewSongPage() {
  return (
    <>
      <PageHead title="New song" sub="Upload the file and the details fill themselves in, or enter them by hand below." crumbs={[{ href: "/admin", label: "Library" }]} />
      <SmartUpload />
      <p className="admin-or">or fill it in by hand</p>
      <Suspense fallback={<Skeleton height={520} />}>
        <NewSong />
      </Suspense>
    </>
  );
}
