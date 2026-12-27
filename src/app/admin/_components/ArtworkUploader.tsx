"use client";

import { useActionState, useEffect, useState } from "react";
import { removeArtwork, uploadArtwork } from "../actions";
import { idle, type ActionState } from "../_lib/action-state";
import { FormMessage, SubmitButton } from "./ui";

const TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif"];
const MAX = 10 * 1024 * 1024;

/**
 * Upload / replace / remove artwork for a song, album or artist. Type, size
 * and dimensions are checked in the browser first (the server and the
 * bucket check again), and the image is previewed before uploading.
 */
export function ArtworkUploader({
  owner,
  id,
  currentUrl,
  label = "Artwork",
}: {
  owner: "songs" | "albums" | "artists";
  id: string;
  currentUrl: string | null;
  label?: string;
}) {
  const [preview, setPreview] = useState<string | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  // After an upload, show the stored image again (React resets the form, so the picked file is gone).
  const [state, formAction] = useActionState(async (prev: ActionState, fd: FormData) => {
    const result = await uploadArtwork(owner, id, prev, fd);
    setPreview(null);
    setSize(null);
    return result;
  }, idle);
  const [removeState, removeAction] = useActionState(removeArtwork.bind(null, owner, id), idle);

  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  const onPick = (file: File | undefined) => {
    setLocalError(null);
    setPreview(null);
    setSize(null);
    if (!file) return;
    if (!TYPES.includes(file.type)) return setLocalError("Use a JPEG, PNG, WebP or AVIF image.");
    if (file.size > MAX) return setLocalError(`The image is ${(file.size / 1048576).toFixed(1)} MB; the limit is 10 MB.`);
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => setSize({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => setLocalError("This file couldn't be read as an image.");
    img.src = url;
    setPreview(url);
  };

  const shown = preview ?? currentUrl;
  const message = removeState.at && (!state.at || removeState.at > state.at) ? removeState : state;

  return (
    <div className="admin-panel admin-artwork">
      <h2>
        {label} <small>JPEG, PNG, WebP, AVIF · up to 10 MB</small>
      </h2>
      <div className="admin-artwork-preview">
        {shown ? (
          // eslint-disable-next-line @next/next/no-img-element -- admin preview of a user-picked blob or a Storage URL
          <img src={shown} alt={preview ? "Selected image preview" : `Current ${label.toLowerCase()}`} />
        ) : (
          <span>No {label.toLowerCase()} yet</span>
        )}
      </div>
      {localError && <div className="admin-msg error" role="alert">{localError}</div>}
      <FormMessage state={message} />
      <form action={formAction} className="admin-actions">
        <label className="admin-btn">
          {currentUrl ? "Choose replacement…" : "Choose image…"}
          <input type="file" name="artwork" accept={TYPES.join(",")} className="sr-only-admin" onChange={(e) => onPick(e.target.files?.[0])} />
        </label>
        <input type="hidden" name="width" value={size?.w ?? ""} />
        <input type="hidden" name="height" value={size?.h ?? ""} />
        <SubmitButton pendingLabel="Uploading…" disabled={!preview || !!localError}>Upload</SubmitButton>
        {size && <span className="text-xs text-muted">{size.w} × {size.h}px</span>}
      </form>
      {currentUrl && !preview && (
        <form action={removeAction}>
          <SubmitButton className="ghost small" pendingLabel="Removing…">Remove {label.toLowerCase()}</SubmitButton>
        </form>
      )}
    </div>
  );
}
