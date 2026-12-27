"use client";

import { useActionState, useState } from "react";
import { createAlbum, createArtist, setAlbumStatus, updateAlbum, updateArtist } from "../actions";
import { idle } from "../_lib/action-state";
import type { AlbumKind, ReleaseStatus } from "@/server/music/types";
import { StatusBadge } from "./StatusBadge";
import { Field, FormMessage, SubmitButton, invalidProps } from "./ui";

export function ArtistForm({ artistId, initial }: { artistId?: string; initial?: { name: string; slug: string; bio: string } }) {
  const [state, action] = useActionState(artistId ? updateArtist.bind(null, artistId) : createArtist, idle);
  const [v, setV] = useState(initial ?? { name: "", slug: "", bio: "" });
  const err = state.fieldErrors ?? {};
  return (
    <form action={action} className="admin-panel" noValidate>
      <h2>{artistId ? "Artist details" : "Add artist"}</h2>
      <FormMessage state={state} />
      <div className="admin-grid">
        <Field label="Name" name="name" error={err.name}>
          <input className="admin-input" name="name" value={v.name} maxLength={200} onChange={(e) => setV({ ...v, name: e.target.value })} {...invalidProps("name", err.name)} />
        </Field>
        <Field label="Slug" name="slug" error={err.slug} hint={artistId ? undefined : "Leave empty to make one from the name."}>
          <input className="admin-input" name="slug" value={v.slug} maxLength={120} spellCheck={false} autoCapitalize="off" onChange={(e) => setV({ ...v, slug: e.target.value })} {...invalidProps("slug", err.slug)} />
        </Field>
        <Field label="Bio" name="bio" error={err.bio} className="span-all">
          <textarea className="admin-textarea" name="bio" value={v.bio} maxLength={5000} onChange={(e) => setV({ ...v, bio: e.target.value })} {...invalidProps("bio", err.bio)} />
        </Field>
      </div>
      <div className="admin-actions mt-4">
        <SubmitButton>{artistId ? "Save artist" : "Add artist"}</SubmitButton>
      </div>
    </form>
  );
}

const KINDS: { value: AlbumKind; label: string }[] = [
  { value: "album", label: "Album" },
  { value: "ep", label: "EP" },
  { value: "single", label: "Single" },
  { value: "compilation", label: "Compilation" },
  { value: "live", label: "Live" },
];

type AlbumValues = { title: string; slug: string; artistId: string; kind: AlbumKind; releaseDate: string; label: string; description: string };

export function AlbumForm({ albumId, initial, artists }: { albumId?: string; initial?: AlbumValues; artists: { id: string; name: string }[] }) {
  const [state, action] = useActionState(albumId ? updateAlbum.bind(null, albumId) : createAlbum, idle);
  const [v, setV] = useState<AlbumValues>(initial ?? { title: "", slug: "", artistId: "", kind: "album", releaseDate: "", label: "", description: "" });
  const err = state.fieldErrors ?? {};
  const set = (k: keyof AlbumValues, value: string) => setV({ ...v, [k]: value });
  return (
    <form action={action} className="admin-panel" noValidate>
      <h2>{albumId ? "Album details" : "Add album"}</h2>
      <FormMessage state={state} />
      {artists.length === 0 && <p className="admin-msg info">Add an artist first.</p>}
      <div className="admin-grid">
        <Field label="Title" name="title" error={err.title} className="span-2">
          <input className="admin-input" name="title" value={v.title} maxLength={300} onChange={(e) => set("title", e.target.value)} {...invalidProps("title", err.title)} />
        </Field>
        <Field label="Slug" name="slug" error={err.slug} hint={albumId ? undefined : "Leave empty to make one from the title."}>
          <input className="admin-input" name="slug" value={v.slug} maxLength={120} spellCheck={false} autoCapitalize="off" onChange={(e) => set("slug", e.target.value)} {...invalidProps("slug", err.slug)} />
        </Field>
        <Field label="Artist" name="artistId" error={err.artistId}>
          <select className="admin-select" name="artistId" value={v.artistId} onChange={(e) => set("artistId", e.target.value)} {...invalidProps("artistId", err.artistId)}>
            <option value="">Choose…</option>
            {artists.map((a) => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </select>
        </Field>
        <Field label="Type" name="kind">
          <select className="admin-select" name="kind" value={v.kind} onChange={(e) => set("kind", e.target.value)}>
            {KINDS.map((k) => (
              <option key={k.value} value={k.value}>{k.label}</option>
            ))}
          </select>
        </Field>
        <Field label="Release date" name="releaseDate" error={err.releaseDate}>
          <input type="date" className="admin-input" name="releaseDate" value={v.releaseDate} onChange={(e) => set("releaseDate", e.target.value)} {...invalidProps("releaseDate", err.releaseDate)} />
        </Field>
        <Field label="Label" name="label" error={err.label}>
          <input className="admin-input" name="label" value={v.label} maxLength={200} onChange={(e) => set("label", e.target.value)} />
        </Field>
        <Field label="Description" name="description" error={err.description} className="span-all">
          <textarea className="admin-textarea" name="description" value={v.description} maxLength={5000} onChange={(e) => set("description", e.target.value)} />
        </Field>
      </div>
      <div className="admin-actions mt-4">
        <SubmitButton>{albumId ? "Save album" : "Add album"}</SubmitButton>
      </div>
    </form>
  );
}

export function AlbumStatusPanel({ albumId, status }: { albumId: string; status: ReleaseStatus }) {
  const [pub, pubAction] = useActionState(setAlbumStatus.bind(null, albumId, "published"), idle);
  const [draft, draftAction] = useActionState(setAlbumStatus.bind(null, albumId, "draft"), idle);
  const state = (pub.at ?? 0) > (draft.at ?? 0) ? pub : draft;
  return (
    <div className="admin-panel grid gap-3">
      <h2>Publishing</h2>
      <div><StatusBadge status={status} /></div>
      <FormMessage state={state} />
      <p className="text-xs text-muted">A draft album hides its title and cover from the public. Its published songs stay visible.</p>
      {status === "published" ? (
        <form action={draftAction}><SubmitButton className="">Unpublish album</SubmitButton></form>
      ) : (
        <form action={pubAction}><SubmitButton>Publish album</SubmitButton></form>
      )}
    </div>
  );
}
