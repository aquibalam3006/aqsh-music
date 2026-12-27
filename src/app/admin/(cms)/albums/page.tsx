import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireAdmin } from "@/server/auth";
import { listAlbums, listArtists } from "@/server/music/admin";
import { AlbumForm } from "../../_components/ArtistAlbumForms";
import { LoadError, PageHead, Skeleton, loadOrError } from "../../_components/PageHead";
import { StatusBadge } from "../../_components/StatusBadge";

export const metadata: Metadata = { title: "Albums" };

async function Albums({ searchParams }: PageProps<"/admin/albums">) {
  const { db } = await requireAdmin();
  const res = await loadOrError(() => listAlbums(db));
  const deleted = (await searchParams).deleted === "1";
  return (
    <>
      {deleted && <div className="admin-msg ok mb-4" role="status">Album deleted.</div>}
      {!res.ok ? (
        <LoadError message={res.message} />
      ) : res.data.length === 0 ? (
        <div className="admin-empty">No albums yet.</div>
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col"><span className="sr-only-admin">Artwork</span></th>
                <th scope="col">Title</th>
                <th scope="col">Status</th>
                <th scope="col">Songs</th>
              </tr>
            </thead>
            <tbody>
              {res.data.map((a) => (
                <tr key={a.id}>
                  <td>
                    {a.artworkUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- storage URLs, small admin thumbnails
                      <img className="admin-thumb" src={a.artworkUrl} alt="" width={40} height={40} loading="lazy" />
                    ) : (
                      <span className="admin-thumb" aria-hidden="true" />
                    )}
                  </td>
                  <td className="title">
                    <Link href={`/admin/albums/${a.id}`}>{a.title}</Link>
                    <div className="sub">{a.artistName} · {a.kind}</div>
                  </td>
                  <td><StatusBadge status={a.status} /></td>
                  <td>{a.songCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

async function NewAlbum() {
  const { db } = await requireAdmin();
  const res = await loadOrError(() => listArtists(db));
  if (!res.ok) return <LoadError message={res.message} />;
  return <AlbumForm artists={res.data.map((a) => ({ id: a.id, name: a.name }))} />;
}

export default function AlbumsPage(props: PageProps<"/admin/albums">) {
  return (
    <>
      <PageHead title="Albums" sub="Albums, EPs and singles." />
      <div className="admin-cols">
        <Suspense fallback={<Skeleton height={300} />}>
          <Albums {...props} />
        </Suspense>
        <aside>
          <Suspense fallback={<Skeleton height={300} />}>
            <NewAlbum />
          </Suspense>
        </aside>
      </div>
    </>
  );
}
