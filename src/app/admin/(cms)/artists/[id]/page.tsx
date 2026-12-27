import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireAdmin } from "@/server/auth";
import { isUuid } from "@/server/music/forms";
import { getArtist, publicArtworkUrl } from "@/server/music/admin";
import { deleteArtist } from "../../../actions";
import { ArtistForm } from "../../../_components/ArtistAlbumForms";
import { ArtworkUploader } from "../../../_components/ArtworkUploader";
import { DeleteDialog } from "../../../_components/DeleteDialog";
import { LoadError, PageHead, Skeleton, loadOrError } from "../../../_components/PageHead";

export const metadata: Metadata = { title: "Edit artist" };

async function EditArtist({ params, searchParams }: PageProps<"/admin/artists/[id]">) {
  const { db } = await requireAdmin();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const res = await loadOrError(() => getArtist(db, id));
  if (!res.ok) return <LoadError message={res.message} />;
  const artist = res.data;
  if (!artist) notFound();
  const created = (await searchParams).created === "1";
  return (
    <>
      <PageHead title={artist.name} crumbs={[{ href: "/admin/artists", label: "Artists" }]}>
        <Link href={`/admin?artist=${artist.id}`} className="admin-btn ghost">View songs</Link>
      </PageHead>
      {created && <div className="admin-msg ok mb-4" role="status">Artist added.</div>}
      <div className="admin-cols">
        <ArtistForm artistId={artist.id} initial={{ name: artist.name, slug: artist.slug, bio: artist.bio ?? "" }} />
        <aside>
          <ArtworkUploader owner="artists" id={artist.id} currentUrl={publicArtworkUrl(db, artist.image_path)} label="Artist photo" />
          <div className="admin-panel grid gap-3">
            <h2>Danger zone</h2>
            <DeleteDialog
              action={deleteArtist.bind(null, artist.id)}
              slug={artist.slug}
              what={artist.name}
              consequences="Only possible once no song or album lists this artist as primary. Credits on other songs are removed."
              buttonLabel="Delete artist…"
            />
          </div>
        </aside>
      </div>
    </>
  );
}

export default function EditArtistPage(props: PageProps<"/admin/artists/[id]">) {
  return (
    <Suspense fallback={<Skeleton height={420} />}>
      <EditArtist {...props} />
    </Suspense>
  );
}
