"use client";

import { useActionState, useState } from "react";
import { archiveSong, publishSong, unpublishSong } from "../actions";
import { idle, type ActionState } from "../_lib/action-state";
import type { ReleaseStatus } from "@/server/music/types";
import { StatusBadge } from "./StatusBadge";
import { Field, FormMessage, SubmitButton } from "./ui";

const latest = (...states: ActionState[]) => states.reduce((a, b) => ((b.at ?? 0) > (a.at ?? 0) ? b : a), idle);

/** Publish now / schedule / unpublish / archive. */
export function PublishPanel({ songId, status, publishedAt, hasAudio }: { songId: string; status: ReleaseStatus; publishedAt: string | null; hasAudio: boolean }) {
  const [pubState, pubAction] = useActionState(publishSong.bind(null, songId), idle);
  const [unpubState, unpubAction] = useActionState(unpublishSong.bind(null, songId), idle);
  const [archState, archAction] = useActionState(archiveSong.bind(null, songId), idle);
  const [when, setWhen] = useState<"now" | "schedule">("now");
  const [local, setLocal] = useState("");
  const scheduled = status === "published" && publishedAt !== null && new Date(publishedAt) > new Date();
  const live = status === "published" && !scheduled;
  const iso = local ? new Date(local).toISOString() : "";
  const state = latest(pubState, unpubState, archState);

  return (
    <div className="admin-panel">
      <h2>Publishing</h2>
      <div className="admin-actions mb-3">
        <StatusBadge status={status} scheduled={scheduled} />
        {publishedAt && status === "published" && (
          <span className="text-xs text-muted">
            {scheduled ? "Goes live " : "Live since "}
            <time dateTime={publishedAt}>{new Date(publishedAt).toLocaleString()}</time>
          </span>
        )}
      </div>
      <FormMessage state={state} />

      {!live && (
        <form action={pubAction} className="grid gap-3">
          {!hasAudio && <p className="admin-msg info">Upload audio before publishing.</p>}
          <fieldset className="admin-actions">
            <legend className="sr-only-admin">When</legend>
            <label className="admin-check">
              <input type="radio" name="when" value="now" checked={when === "now"} onChange={() => setWhen("now")} /> Now
            </label>
            <label className="admin-check">
              <input type="radio" name="when" value="schedule" checked={when === "schedule"} onChange={() => setWhen("schedule")} /> Schedule
            </label>
          </fieldset>
          {when === "schedule" && (
            <Field label="Release at (your local time)" name="publishAt" error={pubState.fieldErrors?.publishAt}>
              <input type="datetime-local" className="admin-input" value={local} onChange={(e) => setLocal(e.target.value)} required />
            </Field>
          )}
          <input type="hidden" name="publishAtIso" value={iso} />
          <div className="admin-actions">
            <SubmitButton pendingLabel="Publishing…" disabled={!hasAudio}>
              {when === "schedule" ? (scheduled ? "Reschedule" : "Schedule release") : "Publish now"}
            </SubmitButton>
          </div>
        </form>
      )}

      {status !== "draft" && (
        <form action={unpubAction} className="mt-3">
          <SubmitButton className="" pendingLabel="Unpublishing…">{scheduled ? "Cancel schedule (back to draft)" : status === "archived" ? "Restore as draft" : "Unpublish"}</SubmitButton>
        </form>
      )}
      {status !== "archived" && (
        <form action={archAction} className="mt-3">
          <SubmitButton className="ghost small" pendingLabel="Archiving…">Archive</SubmitButton>
        </form>
      )}
    </div>
  );
}
