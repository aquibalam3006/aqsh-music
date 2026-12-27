import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireAdmin } from "@/server/auth";
import { isUuid } from "@/server/music/forms";
import { getAlbum, listArtists, publicArtworkUrl } from "@/server/music/admin";
import { deleteAlbum } from "../../../actions";
import { AlbumForm, AlbumStatusPanel } from "../../../_components/ArtistAlbumForms";
import { ArtworkUploader } from "../../../_components/ArtworkUploader";
import { DeleteDialog } from "../../../_components/DeleteDialog";
import { LoadError, PageHead, Skeleton, loadOrError } from "../../../_components/PageHead";

export const metadata: Metadata = { title: "Edit album" };

async function EditAlbum({ params, searchParams }: PageProps<"/admin/albums/[id]">) {
  const { db } = await requireAdmin();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const res = await loadOrError(() => Promise.all([getAlbum(db, id), listArtists(db)]));
  if (!res.ok) return <LoadError message={res.message} />;
  const [album, artists] = res.data;
  if (!album) notFound();
  const created = (await searchParams).created === "1";
  return (
    <>
      <PageHead title={album.title} crumbs={[{ href: "/admin/albums", label: "Albums" }]}>
        <Link href={`/admin?album=${album.id}`} className="admin-btn ghost">View songs</Link>
      </PageHead>
      {created && <div className="admin-msg ok mb-4" role="status">Album added as a draft.</div>}
      <div className="admin-cols">
        <AlbumForm
          albumId={album.id}
          artists={artists.map((a) => ({ id: a.id, name: a.name }))}
          initial={{
            title: album.title,
            slug: album.slug,
            artistId: album.artist_id,
            kind: album.kind,
            releaseDate: album.release_date ?? "",
            label: album.label ?? "",
            description: album.description ?? "",
          }}
        />
        <aside>
          <AlbumStatusPanel albumId={album.id} status={album.status} />
          <ArtworkUploader owner="albums" id={album.id} currentUrl={publicArtworkUrl(db, album.artwork_path)} label="Album artwork" />
          <div className="admin-panel grid gap-3">
            <h2>Danger zone</h2>
            <DeleteDialog
              action={deleteAlbum.bind(null, album.id)}
              slug={album.slug}
              what={`“${album.title}”`}
              consequences="Songs on this album are kept and become singles (no album). The album artwork is removed."
              buttonLabel="Delete album…"
            />
          </div>
        </aside>
      </div>
    </>
  );
}

export default function EditAlbumPage(props: PageProps<"/admin/albums/[id]">) {
  return (
    <Suspense fallback={<Skeleton height={420} />}>
      <EditAlbum {...props} />
    </Suspense>
  );
}
