import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireAdmin } from "@/server/auth";
import { listArtists } from "@/server/music/admin";
import { ArtistForm } from "../../_components/ArtistAlbumForms";
import { LoadError, PageHead, Skeleton, loadOrError } from "../../_components/PageHead";

export const metadata: Metadata = { title: "Artists" };

async function Artists({ searchParams }: PageProps<"/admin/artists">) {
  const { db } = await requireAdmin();
  const res = await loadOrError(() => listArtists(db));
  const deleted = (await searchParams).deleted === "1";
  return (
    <>
      {deleted && <div className="admin-msg ok mb-4" role="status">Artist deleted.</div>}
      {!res.ok ? (
        <LoadError message={res.message} />
      ) : res.data.length === 0 ? (
        <div className="admin-empty">No artists yet.</div>
      ) : (
        <div className="admin-table-wrap">
          <table className="admin-table">
            <thead>
              <tr>
                <th scope="col"><span className="sr-only-admin">Photo</span></th>
                <th scope="col">Name</th>
                <th scope="col">Songs</th>
                <th scope="col">Albums</th>
              </tr>
            </thead>
            <tbody>
              {res.data.map((a) => (
                <tr key={a.id}>
                  <td>
                    {a.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- storage URLs, small admin thumbnails
                      <img className="admin-thumb" src={a.imageUrl} alt="" width={40} height={40} loading="lazy" />
                    ) : (
                      <span className="admin-thumb" aria-hidden="true" />
                    )}
                  </td>
                  <td className="title">
                    <Link href={`/admin/artists/${a.id}`}>{a.name}</Link>
                    <div className="sub">{a.slug}</div>
                  </td>
                  <td>
                    <Link className="underline" href={`/admin?artist=${a.id}`}>{a.songCount}</Link>
                  </td>
                  <td>{a.albumCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export default function ArtistsPage(props: PageProps<"/admin/artists">) {
  return (
    <>
      <PageHead title="Artists" sub="Primary and credited artists." />
      <div className="admin-cols">
        <Suspense fallback={<Skeleton height={300} />}>
          <Artists {...props} />
        </Suspense>
        <aside>
          <ArtistForm />
        </aside>
      </div>
    </>
  );
}
