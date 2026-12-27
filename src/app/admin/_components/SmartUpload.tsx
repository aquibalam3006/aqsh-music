"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { confirmAudioUpload, createSongFromFile, discardAudioUpload, prepareAudioUpload, publishSong, setAlbumStatus, uploadArtwork } from "../actions";
import { idle } from "../_lib/action-state";
import { checkAudioFile, coverForm, put, readSong } from "../_lib/audio-file";

type Row = {
  key: number;
  name: string;
  step: string;
  pct: number | null;
  state: "waiting" | "working" | "done" | "error";
  songId?: string;
  detail?: string;
  /** Nothing confirmed the artist. */
  check?: boolean;
};

/**
 * Automatic upload: pick songs, and each becomes a complete draft. Its tags are read here in the
 * browser, the server looks up what they lack and adds the artists and album, then the audio goes
 * straight to Storage as usual. Files are handled one after another.
 */
export function SmartUpload() {
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>([]);
  const [publish, setPublish] = useState(false);
  const [over, setOver] = useState(false);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const next = useRef(0);
  const publishRef = useRef(publish);

  const one = async (file: File, key: number) => {
    const patch = (p: Partial<Row>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...p } : r)));
    let songId: string | undefined;
    let uploaded: string | null = null;
    try {
      const checked = checkAudioFile(file);
      if ("problem" in checked) throw new Error(checked.problem);
      patch({ state: "working", step: "Reading the file…" });
      const { facts, cover } = await readSong(file, file.name);
      patch({ step: "Identifying the song, finding lyrics…" });
      const made = await createSongFromFile(facts);
      if (!made.ok) throw new Error(made.message);
      songId = made.song.songId;
      const { title, artist, sure, filled, albumId } = made.song;
      patch({ songId, name: `${title} · ${artist}`, check: !sure, detail: `Filled in: ${filled.join(", ")}.`, step: "Uploading…", pct: 0 });

      const ticket = await prepareAudioUpload(songId, checked.type, file.size);
      if (!ticket.ok) throw new Error(ticket.message);
      await put(ticket.signedUrl, file, checked.type, (pct) => patch({ pct }));
      uploaded = ticket.path;
      patch({ step: "Saving…", pct: null });
      const saved = await confirmAudioUpload(songId, ticket.path, facts.durationMs);
      if (saved.status === "error") throw new Error(saved.message);
      uploaded = null;

      const notes: string[] = [];
      if (cover) {
        const art = await uploadArtwork("songs", songId, idle, await coverForm(cover));
        if (art.status === "error") notes.push(`Cover not saved: ${art.message}`);
      }
      let live = false;
      if (publishRef.current && sure) {
        const fd = new FormData();
        fd.set("when", "now");
        const out = await publishSong(songId, idle, fd);
        live = out.status === "ok";
        if (!live) notes.push(out.message ?? "Couldn't publish.");
        else if (albumId) await setAlbumStatus(albumId, "published");
      }
      patch({ state: "done", step: live ? "Published" : "Saved as a draft", detail: [`Filled in: ${filled.join(", ")}.`, ...notes].join(" ") });
    } catch (e) {
      if (songId && uploaded) void discardAudioUpload(songId, uploaded).catch(() => {});
      patch({ state: "error", pct: null, step: e instanceof Error ? e.message : "The upload failed." });
    }
    router.refresh();
  };

  const add = (files: FileList | null) => {
    for (const file of Array.from(files ?? [])) {
      const key = next.current++;
      setRows((all) => [...all, { key, name: file.name, step: "Waiting…", pct: null, state: "waiting" }]);
      queue.current = queue.current.then(() => one(file, key));
    }
  };

  return (
    <section className="admin-panel smart-upload" aria-labelledby="smart-h">
      <h2 id="smart-h">
        Automatic upload <small>MP3, M4A, AAC, OGG, WebM, FLAC, WAV · up to 100 MB each</small>
      </h2>
      <label
        className="smart-drop"
        data-over={over || undefined}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          add(e.dataTransfer.files);
        }}
      >
        <input
          type="file"
          accept="audio/*,.flac,.m4a"
          multiple
          className="sr-only-admin"
          onChange={(e) => {
            add(e.target.files);
            e.target.value = "";
          }}
        />
        <b>Drop songs here, or click to choose</b>
        <span>Title, artist, album, cover, lyrics, genre and date are filled in for you.</span>
      </label>
      <label className="admin-check">
        <input
          type="checkbox"
          name="autoPublish"
          checked={publish}
          onChange={(e) => {
            setPublish(e.target.checked);
            publishRef.current = e.target.checked;
          }}
        />
        Publish straight away (only songs whose artist is certain)
      </label>
      {rows.length > 0 && (
        <ul className="smart-rows" aria-live="polite">
          {rows.map((r) => (
            <li key={r.key} data-state={r.state}>
              <div className="smart-row-head">
                <b>{r.name}</b>
                {r.songId && r.state !== "working" && (
                  <Link href={`/admin/songs/${r.songId}`} className="admin-btn small">Open</Link>
                )}
              </div>
              <span className="smart-step">
                {r.step}
                {r.pct !== null && ` ${r.pct}%`}
              </span>
              {r.pct !== null && (
                <div className="admin-progress" role="progressbar" aria-label={`Upload progress of ${r.name}`} aria-valuenow={r.pct} aria-valuemin={0} aria-valuemax={100}>
                  <i style={{ width: `${r.pct}%` }} />
                </div>
              )}
              {r.detail && <span className="smart-step">{r.detail}</span>}
              {r.check && <span className="admin-msg info">The file doesn’t name the artist clearly. Open the song and check it before publishing.</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
