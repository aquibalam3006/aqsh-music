"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { confirmAudioUpload, discardAudioUpload, prepareAudioUpload } from "../actions";
import { checkAudioFile, put, readDuration } from "../_lib/audio-file";

type Phase = { kind: "idle" } | { kind: "uploading"; pct: number } | { kind: "saving" } | { kind: "done"; message: string } | { kind: "error"; message: string };

/**
 * Audio upload straight from the browser to the private Storage bucket via a
 * one-time signed URL (the file never passes through the app server or the
 * database), then the song records the file's path, type, size and duration.
 */
export function AudioUploader({ songId, previewUrl, meta }: { songId: string; previewUrl: string | null; meta: { type: string | null; size: number | null; durationMs: number | null } }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const busy = phase.kind === "uploading" || phase.kind === "saving";

  const upload = async (file: File | undefined) => {
    if (!file) return;
    const checked = checkAudioFile(file);
    if ("problem" in checked) return setPhase({ kind: "error", message: checked.problem });
    const { type } = checked;
    setPhase({ kind: "uploading", pct: 0 });
    let uploadedPath: string | null = null;
    try {
      const [ticket, durationMs] = await Promise.all([prepareAudioUpload(songId, type, file.size), readDuration(file)]);
      if (!ticket.ok) throw new Error(ticket.message);
      await put(ticket.signedUrl, file, type, (pct) => setPhase({ kind: "uploading", pct }));
      uploadedPath = ticket.path;
      setPhase({ kind: "saving" });
      const result = await confirmAudioUpload(songId, ticket.path, durationMs);
      if (result.status === "error") throw new Error(result.message);
      uploadedPath = null;
      setPhase({ kind: "done", message: `Uploaded "${file.name}".` });
      router.refresh();
    } catch (e) {
      // Uploaded but not attached: don't leave the file behind (the server removes it too
      // when its own checks fail; this covers a lost connection or a failed save).
      if (uploadedPath) void discardAudioUpload(songId, uploadedPath).catch(() => {});
      setPhase({ kind: "error", message: e instanceof Error ? e.message : "The upload failed." });
    } finally {
      if (input.current) input.current.value = "";
    }
  };

  return (
    <div className="admin-panel">
      <h2>
        Audio <small>MP3, M4A, AAC, OGG, WebM, FLAC, WAV · up to 100 MB</small>
      </h2>
      {previewUrl ? (
        <>
          <audio controls preload="none" src={previewUrl} aria-label="Preview the uploaded audio" />
          <dl className="admin-meta mt-3">
            <dt>Type</dt>
            <dd>{meta.type}</dd>
            <dt>Size</dt>
            <dd>{meta.size ? `${(meta.size / 1048576).toFixed(1)} MB` : "—"}</dd>
            <dt>Length</dt>
            <dd>{meta.durationMs ? `${Math.floor(meta.durationMs / 60000)}:${String(Math.round((meta.durationMs % 60000) / 1000)).padStart(2, "0")}` : "—"}</dd>
          </dl>
        </>
      ) : (
        <p className="admin-msg info">No audio yet. A song can’t be published without it.</p>
      )}
      <div aria-live="polite" className="mt-3 grid gap-2">
        {phase.kind === "uploading" && (
          <>
            <div className="admin-progress" role="progressbar" aria-label="Upload progress" aria-valuenow={phase.pct} aria-valuemin={0} aria-valuemax={100}>
              <i style={{ width: `${phase.pct}%` }} />
            </div>
            <span className="text-xs text-muted">Uploading… {phase.pct}%</span>
          </>
        )}
        {phase.kind === "saving" && <span className="text-xs text-muted">Saving to the song…</span>}
        {phase.kind === "done" && <div className="admin-msg ok" role="status">{phase.message}</div>}
        {phase.kind === "error" && <div className="admin-msg error" role="alert">{phase.message}</div>}
      </div>
      <div className="admin-actions mt-3">
        <label className="admin-btn" aria-disabled={busy}>
          {busy ? "Uploading…" : previewUrl ? "Replace audio…" : "Upload audio…"}
          <input ref={input} type="file" accept="audio/*" className="sr-only-admin" disabled={busy} onChange={(e) => upload(e.target.files?.[0])} />
        </label>
      </div>
    </div>
  );
}
