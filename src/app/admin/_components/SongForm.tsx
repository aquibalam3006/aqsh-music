"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { createSong, updateSong } from "../actions";
import { idle } from "../_lib/action-state";
import { Field, FormMessage, SubmitButton, invalidProps } from "./ui";

type Option = { id: string; name: string };
type AlbumOption = { id: string; title: string; artistName: string };
type Tag = { slug: string; name: string };
type Credit = { artistId: string; role: string };

export type SongFormValues = {
  title: string;
  slug: string;
  artistId: string;
  albumId: string;
  trackNumber: string;
  discNumber: string;
  duration: string;
  releaseDate: string;
  isrc: string;
  explicit: boolean;
  bpm: string;
  musicalKey: string;
  description: string;
  lyrics: string;
  genres: string[];
  moods: string[];
  credits: Credit[];
};

export const emptySong: SongFormValues = {
  title: "", slug: "", artistId: "", albumId: "", trackNumber: "", discNumber: "1", duration: "", releaseDate: "",
  isrc: "", explicit: false, bpm: "", musicalKey: "", description: "", lyrics: "", genres: [], moods: [], credits: [],
};

const ROLES = ["featured", "remixer", "producer", "composer"];

/**
 * Create / edit a song's metadata, genres, moods and credits. Fields are
 * controlled, so a failed save keeps everything the editor typed (React
 * resets uncontrolled forms after each action).
 */
export function SongForm({
  songId,
  initial,
  artists,
  albums,
  genres,
  moods,
}: {
  songId?: string;
  initial: SongFormValues;
  artists: Option[];
  albums: AlbumOption[];
  genres: Tag[];
  moods: Tag[];
}) {
  const action = songId ? updateSong.bind(null, songId) : createSong;
  const [state, formAction] = useActionState(action, idle);
  const [v, setV] = useState(initial);
  const set = <K extends keyof SongFormValues>(key: K, value: SongFormValues[K]) => setV((s) => ({ ...s, [key]: value }));
  const toggle = (key: "genres" | "moods", slug: string) =>
    setV((s) => ({ ...s, [key]: s[key].includes(slug) ? s[key].filter((x) => x !== slug) : [...s[key], slug] }));
  const err = state.fieldErrors ?? {};

  const text = (name: keyof SongFormValues, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <input
      className="admin-input"
      name={name}
      value={v[name] as string}
      onChange={(e) => set(name, e.target.value as never)}
      {...invalidProps(name, err[name])}
      {...props}
    />
  );

  return (
    <form action={formAction} className="admin-panel" noValidate>
      <h2>{songId ? "Details" : "New song"}</h2>
      <FormMessage state={state} />

      {artists.length === 0 && (
        <p className="admin-msg info">
          Add an artist first: <Link href="/admin/artists" className="underline">Artists</Link>.
        </p>
      )}

      <div className="admin-grid">
        <Field label="Title" name="title" error={err.title} className="span-2">
          {text("title", { required: true, maxLength: 300, autoFocus: !songId })}
        </Field>
        <Field label="Slug" name="slug" error={err.slug} hint={songId ? "Changing it changes the song's URL." : "Leave empty to make one from the title."}>
          {text("slug", { maxLength: 120, placeholder: "night-bus-hymns", spellCheck: false, autoCapitalize: "off" })}
        </Field>
        <Field label="Primary artist" name="artistId" error={err.artistId}>
          <select className="admin-select" name="artistId" value={v.artistId} onChange={(e) => set("artistId", e.target.value)} required {...invalidProps("artistId", err.artistId)}>
            <option value="">Choose…</option>
            {artists.map((a) => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </select>
        </Field>
        <Field label="Album" name="albumId" error={err.albumId} hint="Optional">
          <select className="admin-select" name="albumId" value={v.albumId} onChange={(e) => set("albumId", e.target.value)} {...invalidProps("albumId", err.albumId)}>
            <option value="">No album</option>
            {albums.map((a) => (
              <option key={a.id} value={a.id}>{a.title} — {a.artistName}</option>
            ))}
          </select>
        </Field>
        <Field label="Track number" name="trackNumber" error={err.trackNumber}>
          {text("trackNumber", { inputMode: "numeric", placeholder: "1" })}
        </Field>
        <Field label="Disc" name="discNumber" error={err.discNumber}>
          {text("discNumber", { inputMode: "numeric" })}
        </Field>
        <Field label="Duration" name="duration" error={err.duration} hint="m:ss. Filled in from the audio upload.">
          {text("duration", { placeholder: "3:45", inputMode: "numeric" })}
        </Field>
        <Field label="Release date" name="releaseDate" error={err.releaseDate}>
          {text("releaseDate", { type: "date" })}
        </Field>
        <Field label="ISRC" name="isrc" error={err.isrc} hint="Optional, e.g. GBAYE2400001">
          {text("isrc", { maxLength: 15, spellCheck: false, autoCapitalize: "characters" })}
        </Field>
        <Field label="BPM" name="bpm" error={err.bpm}>
          {text("bpm", { inputMode: "decimal" })}
        </Field>
        <Field label="Key" name="musicalKey" error={err.musicalKey}>
          {text("musicalKey", { maxLength: 12, placeholder: "F♯ minor" })}
        </Field>
        <label className="admin-check">
          <input type="checkbox" name="explicit" checked={v.explicit} onChange={(e) => set("explicit", e.target.checked)} />
          Explicit
        </label>

        <fieldset className="admin-field span-all">
          <legend className="mb-1.5 text-xs text-muted">Genres {err.genres && <span className="error">{err.genres}</span>}</legend>
          <div className="admin-chips">
            {genres.map((g) => (
              <label key={g.slug} className="admin-chip">
                <input type="checkbox" name="genres" value={g.slug} checked={v.genres.includes(g.slug)} onChange={() => toggle("genres", g.slug)} />
                <span>{g.name}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="admin-field span-all">
          <legend className="mb-1.5 text-xs text-muted">Moods {err.moods && <span className="error">{err.moods}</span>}</legend>
          <div className="admin-chips">
            {moods.map((m) => (
              <label key={m.slug} className="admin-chip">
                <input type="checkbox" name="moods" value={m.slug} checked={v.moods.includes(m.slug)} onChange={() => toggle("moods", m.slug)} />
                <span>{m.name}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="admin-field span-all">
          <legend className="mb-1.5 text-xs text-muted">Other credits</legend>
          {err.credits && <span className="error" role="alert">{err.credits}</span>}
          {v.credits.map((c, i) => (
            <div key={i} className="admin-actions">
              <select className="admin-select max-w-64" name="creditArtist" aria-label={`Credit ${i + 1} artist`} value={c.artistId}
                onChange={(e) => set("credits", v.credits.map((x, j) => (j === i ? { ...x, artistId: e.target.value } : x)))}>
                <option value="">Artist…</option>
                {artists.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
              <select className="admin-select max-w-40" name="creditRole" aria-label={`Credit ${i + 1} role`} value={c.role}
                onChange={(e) => set("credits", v.credits.map((x, j) => (j === i ? { ...x, role: e.target.value } : x)))}>
                {ROLES.map((r) => (
                  <option key={r} value={r}>{r[0].toUpperCase() + r.slice(1)}</option>
                ))}
              </select>
              <button type="button" className="admin-btn ghost small" onClick={() => set("credits", v.credits.filter((_, j) => j !== i))}>
                Remove
              </button>
            </div>
          ))}
          <div>
            <button type="button" className="admin-btn small" onClick={() => set("credits", [...v.credits, { artistId: "", role: "featured" }])}>
              Add credit
            </button>
          </div>
        </fieldset>

        <Field label="Description" name="description" error={err.description} className="span-all">
          <textarea className="admin-textarea" name="description" value={v.description} maxLength={5000} onChange={(e) => set("description", e.target.value)} {...invalidProps("description", err.description)} />
        </Field>
        <Field label="Lyrics" name="lyrics" error={err.lyrics} className="span-all">
          <textarea className="admin-textarea min-h-40" name="lyrics" value={v.lyrics} maxLength={20000} onChange={(e) => set("lyrics", e.target.value)} {...invalidProps("lyrics", err.lyrics)} />
        </Field>
      </div>

      <div className="admin-actions mt-5">
        <SubmitButton pendingLabel={songId ? "Saving…" : "Creating…"}>{songId ? "Save details" : "Create draft"}</SubmitButton>
        {!songId && <span className="text-xs text-muted">New songs are drafts. Add audio and artwork next, then publish.</span>}
      </div>
    </form>
  );
}
