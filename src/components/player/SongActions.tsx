"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { addExternalToPlaylist, addToNewPlaylist, addToPlaylist } from "@/app/(site)/_account/library-actions";
import { idle, type AuthFormState } from "@/app/(site)/_account/form-state";
import { externalFields, isExternalTrack, type SongFields } from "@/lib/external-ref";
import { PLAYLIST_NAME_MAX } from "@/lib/profile-validation";
import { CheckIcon, HeartIcon, PlusIcon } from "./icons";
import { useLibrary } from "./LibraryProvider";
import type { PlayerTrack } from "./queue";
import "./song-actions.css";

/*
 * The heart (save) and the plus (add to a playlist), wherever a song is shown: search results,
 * the library, playlists and the player. Uploads are saved to the library; Spotify and YouTube
 * songs go to the "Liked songs" playlist. Visitors who aren't signed in are taken to sign in.
 */

const SignIn = () => (
  <Link href="/login" prefetch={false} className="account-link">
    Sign in
  </Link>
);

function SignInLink({ label, children }: { label: string; children: ReactNode }) {
  const path = usePathname();
  return (
    <Link href={`/login?next=${encodeURIComponent(path)}`} prefetch={false} className="row-icon" aria-label={`${label} (sign in first)`} title="Sign in to save songs">
      {children}
    </Link>
  );
}

function Heart({ title, saved, toggle }: { title: string; saved: boolean; toggle: () => Promise<"saved" | "removed" | "signed-out" | "error"> }) {
  const [note, setNote] = useState<"signed-out" | "error" | null>(null);
  return (
    <>
      <button
        type="button"
        className="row-icon"
        data-heart=""
        aria-pressed={saved}
        aria-label={saved ? `Remove ${title} from saved songs` : `Save ${title}`}
        title={saved ? "Remove from saved songs" : "Save"}
        onClick={async () => {
          const outcome = await toggle();
          setNote(outcome === "signed-out" || outcome === "error" ? outcome : null);
        }}
        data-failed={note ? "" : undefined}
      >
        <HeartIcon filled={saved} />
      </button>
      {note && (
        <span className="row-note" role="alert" data-tone="error">
          {note === "error" ? "Couldn't save. Try again." : <SignIn />}
        </span>
      )}
    </>
  );
}

/** The heart for any song. */
export function SaveToggle({ track }: { track: PlayerTrack }) {
  const library = useLibrary();
  if (library.status !== "loading" && !library.signedIn) {
    return (
      <SignInLink label={`Save ${track.title}`}>
        <HeartIcon />
      </SignInLink>
    );
  }
  if (isExternalTrack(track)) {
    const { source, externalId } = track.external;
    return <Heart title={track.title} saved={library.isLiked(source, externalId)} toggle={() => library.toggleLiked(externalFields(track))} />;
  }
  return <Heart title={track.title} saved={library.isSaved(track.id)} toggle={() => library.toggleSaved(track.id)} />;
}

/**
 * The plus button: a small menu with the listener's playlists, and a field that makes a new one
 * with the song in it.
 */
export function AddToPlaylist({ track }: { track: PlayerTrack }) {
  const library = useLibrary();
  const { playlists } = library;
  const fields: SongFields = isExternalTrack(track) ? externalFields(track) : { songId: track.id };
  const label = `Add ${track.title} to a playlist`;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [added, setAdded] = useState<string[]>([]);
  const [note, setNote] = useState<AuthFormState>(idle);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const menu = box.current?.querySelector<HTMLElement>(".add-menu");
    menu?.querySelector<HTMLElement>("button, input")?.focus({ preventScroll: true });
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Keep the whole menu above the player, also when a new playlist or a message makes it taller.
  useEffect(() => {
    if (open) box.current?.querySelector(".add-menu")?.scrollIntoView({ block: "nearest" });
  }, [open, playlists.length, note]);

  const send = async (action: (prev: AuthFormState, fd: FormData) => Promise<AuthFormState>, extra: Record<string, string>) => {
    if (busy) return;
    const fd = new FormData();
    for (const [key, value] of Object.entries({ ...fields, ...extra })) fd.set(key, value);
    setBusy(true);
    let result: AuthFormState;
    try {
      result = await action(idle, fd);
    } catch {
      result = { status: "error", message: "Couldn't reach the site. Try again." };
    }
    setBusy(false);
    setNote(result);
    if (result.status !== "ok") return;
    const id = extra.playlistId ?? result.id;
    if (id) setAdded((all) => [...all, id]);
    if (extra.newName) setName("");
    library.refresh(); // adding to "Liked songs" fills the heart
  };

  if (library.status !== "loading" && !library.signedIn) {
    return (
      <SignInLink label={label}>
        <PlusIcon />
      </SignInLink>
    );
  }
  return (
    <div className="add-box" ref={box}>
      <button
        ref={button}
        type="button"
        className="row-icon"
        data-add=""
        aria-label={label}
        title="Add to a playlist"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => {
          setNote(idle);
          setOpen(!open);
        }}
      >
        <PlusIcon />
      </button>
      {open && (
        <div id={menuId} className="add-menu" role="group" aria-label={label} aria-busy={busy}>
          {playlists.length > 0 && (
            <ul>
              {playlists.map((p) => (
                <li key={p.id}>
                  <button type="button" disabled={busy} onClick={() => send("songId" in fields ? addToPlaylist : addExternalToPlaylist, { playlistId: p.id })}>
                    <span>{p.name}</span>
                    {added.includes(p.id) && <CheckIcon />}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim()) void send(addToNewPlaylist, { newName: name });
            }}
          >
            <input
              name="newName"
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-label="New playlist name"
              placeholder="New playlist"
              autoComplete="off"
              maxLength={PLAYLIST_NAME_MAX}
            />
            <button type="submit" disabled={busy || !name.trim()}>
              Create
            </button>
          </form>
          {note.status !== "idle" && (
            <p className="row-note" role={note.status === "error" ? "alert" : "status"} data-tone={note.status}>
              {note.message} {note.code === "signed-out" && <SignIn />}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
