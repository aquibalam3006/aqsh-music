"use client";

import Link from "next/link";
import { Avatar } from "@/components/ui/Avatar";
import { useActionState, useEffect, useId, useRef, useState, useTransition } from "react";
import {
  deleteAccount,
  removeAvatar,
  saveFavourites,
  savePlaybackPrefs,
  uploadAvatar,
} from "@/app/(site)/_account/library-actions";
import { idle, type AuthFormState } from "@/app/(site)/_account/form-state";
import { AVATAR_MAX_BYTES, AVATAR_SIZE } from "@/lib/profile-validation";
import { useLibrary } from "@/components/player/LibraryProvider";
import { BusyForm, Field, Message, Submit } from "./AccountForms";

// ---------------------------------------------------------------------------
// Profile picture
// ---------------------------------------------------------------------------

/**
 * Crop the picture to a centred square and re-encode it at AVATAR_SIZE px.
 * That keeps uploads small and drops camera metadata (such as location).
 */
async function squareImage(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = Math.min(AVATAR_SIZE, side);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const encode = (type: string, quality: number) => new Promise<Blob | null>((res) => canvas.toBlob(res, type, quality));
  // WebP where the browser can write it (it falls back to PNG silently otherwise), else JPEG.
  let blob = await encode("image/webp", 0.86);
  if (!blob || blob.type !== "image/webp") blob = await encode("image/jpeg", 0.88);
  if (!blob) throw new Error("encode failed");
  return blob;
}

export function AvatarForm({ url, name }: { url: string | null; name: string }) {
  const [state, action] = useActionState(uploadAvatar, idle);
  const [removeState, remove] = useActionState(removeAvatar, idle);
  const [pending, startTransition] = useTransition();
  // `base`: the upload result the preview was picked after. A newer success means it's been saved.
  const [picked, setPreview] = useState<{ blob: Blob; url: string; base: number | undefined } | null>(null);
  const preview = picked && (picked.base === state.at || state.status === "error") ? picked : null;
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();

  useEffect(() => () => (picked ? URL.revokeObjectURL(picked.url) : undefined), [picked]);

  const onPick = async (file: File | undefined) => {
    setProblem(null);
    if (!file) return;
    if (!file.type.startsWith("image/")) return setProblem("Choose an image file (JPEG, PNG or WebP).");
    try {
      const blob = await squareImage(file);
      if (blob.size > AVATAR_MAX_BYTES) return setProblem("That picture is still too large after resizing. Try another.");
      setPreview({ blob, url: URL.createObjectURL(blob), base: state.at });
    } catch {
      setProblem("This picture can't be opened here. Try a JPEG or PNG.");
    } finally {
      if (input.current) input.current.value = "";
    }
  };

  const save = () => {
    if (!preview) return;
    const fd = new FormData();
    fd.set("avatar", new File([preview.blob], `avatar.${preview.blob.type === "image/webp" ? "webp" : "jpg"}`, { type: preview.blob.type }));
    startTransition(() => action(fd));
  };

  const shown = preview?.url ?? url;
  const latest = (removeState.at ?? 0) > (state.at ?? 0) ? removeState : state;
  return (
    <div className="avatar-form">
      <Avatar url={shown} name={name} />
      <div className="avatar-controls">
        <Message state={problem ? { status: "error", message: problem, at: 1 } : latest} />
        <input
          ref={input}
          id={id}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/*"
          className="sr-only"
          data-avatar-input=""
          onChange={(e) => void onPick(e.target.files?.[0])}
        />
        <div className="account-actions">
          {preview ? (
            <>
              <button type="button" className="account-btn" onClick={save} disabled={pending} data-pending={pending ? "" : undefined}>
                {pending ? "Saving…" : "Save picture"}
              </button>
              <button type="button" className="account-btn account-btn-quiet" onClick={() => setPreview(null)} disabled={pending}>
                Cancel
              </button>
            </>
          ) : (
            <>
              <label htmlFor={id} className="account-btn" role="button" tabIndex={0} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), input.current?.click())}>
                {url ? "Change picture" : "Add a picture"}
              </label>
              {url && (
                <form action={remove}>
                  <Submit pending="Removing" quiet>
                    Remove
                  </Submit>
                </form>
              )}
            </>
          )}
        </div>
        <p className="field-hint">Square pictures work best. We crop to the centre and resize it to {AVATAR_SIZE} px.</p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Favourites
// ---------------------------------------------------------------------------

type Choice = { id: string; name: string };

function ChipGroup({ legend, field, choices, selected, empty }: { legend: string; field: string; choices: Choice[]; selected: string[]; empty: string }) {
  return (
    <fieldset className="chips-group">
      <legend className="field-label">{legend}</legend>
      {choices.length === 0 ? (
        <p className="field-hint">{empty}</p>
      ) : (
        <div className="chips">
          {choices.map((c) => (
            <label key={c.id} className="chip">
              <input type="checkbox" name={field} value={c.id} defaultChecked={selected.includes(c.id)} />
              <span>{c.name}</span>
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
}

export function FavouritesForm({
  choices,
  selected,
}: {
  choices: { artists: Choice[]; genres: Choice[]; moods: Choice[] };
  selected: { artists: string[]; genres: string[]; moods: string[] };
}) {
  const [state, action] = useActionState(saveFavourites, idle);
  return (
    <BusyForm action={action} label="Favourites">
      <Message state={state} />
      <ChipGroup legend="Artists" field="artist" choices={choices.artists} selected={selected.artists} empty="No artists yet. They appear here once their songs are published." />
      <ChipGroup legend="Genres" field="genre" choices={choices.genres} selected={selected.genres} empty="No genres yet." />
      <ChipGroup legend="Moods" field="mood" choices={choices.moods} selected={selected.moods} empty="No moods yet." />
      <div className="account-actions">
        <Submit pending="Saving">Save favourites</Submit>
      </div>
    </BusyForm>
  );
}

// ---------------------------------------------------------------------------
// Playback preferences
// ---------------------------------------------------------------------------

function Toggle({ name, label, hint, defaultChecked }: { name: string; label: string; hint: string; defaultChecked: boolean }) {
  const id = useId();
  return (
    <div className="toggle">
      <input id={id} type="checkbox" role="switch" name={name} defaultChecked={defaultChecked} aria-describedby={`${id}-hint`} />
      <label htmlFor={id}>{label}</label>
      <p id={`${id}-hint`} className="field-hint">
        {hint}
      </p>
    </div>
  );
}

export function PlaybackPrefsForm({ prefs }: { prefs: { explicit: boolean; autoplay: boolean } }) {
  const [state, action] = useActionState(savePlaybackPrefs, idle);
  const { refresh } = useLibrary();
  // The player follows the new preferences straight away.
  useEffect(() => {
    if (state.status === "ok") refresh();
  }, [state.at, state.status, refresh]);
  const current = state.status === "ok" && state.values ? { explicit: state.values.explicit === "true", autoplay: state.values.autoplay === "true" } : prefs;
  return (
    <BusyForm action={action} label="Music preferences">
      <Message state={state} />
      <Toggle
        key={`a${state.at}`}
        name="autoplay"
        label="Play the next song automatically"
        hint="Off: the player stops when a song ends."
        defaultChecked={current.autoplay}
      />
      <Toggle
        key={`e${state.at}`}
        name="explicit"
        label="Include explicit songs"
        hint="Off: songs marked explicit are left out of what the player queues."
        defaultChecked={current.explicit}
      />
      <div className="account-actions">
        <Submit pending="Saving">Save preferences</Submit>
      </div>
    </BusyForm>
  );
}

// ---------------------------------------------------------------------------
// Delete account
// ---------------------------------------------------------------------------

export function DeleteAccountForm() {
  const [state, action] = useActionState(deleteAccount, idle as AuthFormState);
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <div className="account-actions">
        <button type="button" className="account-btn account-btn-quiet" onClick={() => setOpen(true)}>
          Delete account…
        </button>
      </div>
    );
  }
  return (
    <BusyForm action={action} label="Delete account">
      <p className="account-intro">
        This deletes your account, profile, picture, favourites, saved songs and playlists. It can&apos;t be undone.
      </p>
      <Message state={state} />
      <Field key={`p${state.at}`} name="password" label="Your password" type="password" autoComplete="current-password" required errors={state.fieldErrors} hint={<>Signed in with a code and never set one? <Link href="/forgot-password" className="account-link">Set a password</Link> first.</>} autoFocus />
      <div className="field">
        <label className="check">
          <input type="checkbox" name="understood" aria-invalid={state.fieldErrors?.understood ? true : undefined} />
          <span>I understand everything in my account will be deleted.</span>
        </label>
        {state.fieldErrors?.understood && <p className="field-error">{state.fieldErrors.understood}</p>}
      </div>
      <div className="account-actions">
        <Submit pending="Deleting">Delete my account</Submit>
        <button type="button" className="account-btn account-btn-quiet" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </BusyForm>
  );
}
