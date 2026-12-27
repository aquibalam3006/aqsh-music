"use client";

import Form from "next/form";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, useLayoutEffect, type KeyboardEvent, type ReactNode } from "react";
import type { Suggestions } from "@/app/api/me/suggest/route";
import { useLibrary } from "@/components/player/LibraryProvider";
import { usePlayer } from "@/components/player/PlayerProvider";
import { Thumb } from "@/components/ui/Thumb";
import { remember } from "./recent";

/*
 * The search field with suggestions while typing (/api/me/suggest): artists to search for, and
 * songs to play straight away. Up and Down choose one, Enter takes it (or searches for what was
 * typed), Escape puts the list away. Without JavaScript it is a plain search form.
 *
 * The field is part of the page's first, static piece and is never replaced, so nothing typed into
 * it early is lost. What depends on the request (the search in the address, the listener) arrives
 * later, through <SearchState> among its children.
 */

type Arrived = { q: string; scope: string; owner: string };
const ArriveContext = createContext<(state: Arrived) => void>(() => {});

export function SearchState({ q, scope, owner }: Arrived) {
  const arrive = useContext(ArriveContext);
  useEffect(() => arrive({ q, scope, owner }), [arrive, q, scope, owner]);
  return null;
}

/** Ask only once the typing pauses for this long (ms): each new text may cost a Spotify search. */
const PAUSE = 280;
const NONE: Suggestions = { artists: [], tracks: [] };
/** Answers of this page load, so deleting a letter doesn't ask again. */
const known = new Map<string, Suggestions>();

const searchUrl = (q: string, scope: string) => `/account/discover?${new URLSearchParams({ q, ...(scope === "all" ? {} : { in: scope }) })}`;

export function SearchBox({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { playRelated } = usePlayer();
  const { prefs } = useLibrary();
  const [{ scope, owner }, setArrived] = useState<Pick<Arrived, "scope"> & { owner?: string }>({ scope: "all" });
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  /** The last answer; it stays up while the next one is on its way. */
  const [found, setFound] = useState<Suggestions>(NONE);
  const root = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  /** The listener is writing something of their own: the search in the address doesn't replace it. */
  const writing = useRef(false);
  const arrive = useCallback(({ q, scope, owner }: Arrived) => {
    setArrived({ scope, owner });
    const el = field.current;
    if (!el || writing.current) return;
    el.value = q;
    setText(q);
  }, []);
  // Letters typed before the page was ready to listen are in the field already: take them up.
  // (A layout effect: before the address's search arrives.)
  useLayoutEffect(() => {
    const el = field.current;
    if (!el?.value || document.activeElement !== el) return;
    writing.current = true;
    setText(el.value);
    setOpen(true);
  }, []);
  const typed = text.replace(/\s+/g, " ").trim().toLowerCase();

  useEffect(() => {
    if (!open || typed.length < 2) return;
    const stop = new AbortController();
    const timer = window.setTimeout(
      () => {
        const before = known.get(typed);
        if (before) return setFound(before);
        fetch(`/api/me/suggest?${new URLSearchParams({ q: typed })}`, { cache: "no-store", signal: stop.signal })
          .then(async (r) => {
            if (!r.ok) return;
            const next = (await r.json()) as Suggestions;
            if (next.tracks.length) known.set(typed, next);
            setFound(next);
            setActive(-1);
          })
          .catch(() => {}); // only suggestions: the search itself still works
      },
      known.has(typed) ? 0 : PAUSE,
    );
    return () => {
      window.clearTimeout(timer);
      stop.abort();
    };
  }, [typed, open]);

  const close = () => {
    setOpen(false);
    setActive(-1);
  };
  const tracks = found.tracks.filter((t) => prefs.explicit || !t.explicit);
  const options = [
    ...found.artists.map((name) => ({ key: `artist:${name}`, name, sub: "Artist", art: null as string | null, artist: true, take: () => router.push(searchUrl(name, "all")) })),
    ...tracks.map((t) => ({
      key: t.id,
      name: t.title,
      sub: `${t.external ? "Song" : "Song on AQSH"} • ${t.artist}`,
      art: t.artworkUrl,
      artist: false,
      take: () => {
        playRelated(t);
        if (owner) remember(owner, t);
      },
    })),
  ];
  const shown = open && typed.length >= 2 && options.length > 0;
  const take = (i: number) => {
    close();
    writing.current = false;
    options[i]?.take();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape" && shown) {
      e.preventDefault(); // the first Escape only closes the list; the text stays
      close();
    } else if (shown && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      const n = options.length + 1; // -1: back in the field
      setActive((a) => ((a + 1 + (e.key === "ArrowDown" ? 1 : -1) + n) % n) - 1);
    } else if (e.key === "Enter" && shown && active >= 0) {
      e.preventDefault();
      take(active);
    }
  };

  return (
    <div
      ref={root}
      className="search-box"
      onBlur={(e) => {
        if (!root.current?.contains(e.relatedTarget)) close();
      }}
    >
      <Form action="/account/discover" className="discover-form" role="search" aria-label="Search music" onSubmit={() => {
          writing.current = false;
          close();
        }}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round">
          <circle cx="10.5" cy="10.5" r="7" />
          <path d="M15.8 15.8 21.5 21.5" />
        </svg>
        <input
          id="discover-q"
          name="q"
          type="search"
          ref={field}
          onChange={(e) => {
            writing.current = true;
            setText(e.currentTarget.value);
            setOpen(true);
            setActive(-1);
          }}
          onKeyDown={onKeyDown}
          maxLength={100}
          required
          autoComplete="off"
          enterKeyHint="search"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={shown}
          aria-controls="search-suggestions"
          aria-activedescendant={shown && active >= 0 ? `suggestion-${active}` : undefined}
          aria-label="Song, artist or person"
          placeholder="What do you want to play?"
        />
        {scope !== "all" && <input type="hidden" name="in" value={scope} />}
        <button type="submit">Search</button>
      </Form>
      {shown && (
        // Pressing in the list must not take the focus out of the field (that would close it first).
        <ul id="search-suggestions" className="search-suggestions" role="listbox" aria-label="Suggestions" onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}>
          {options.map((o, i) => (
            <li key={o.key} id={`suggestion-${i}`} role="option" aria-selected={i === active} onClick={() => take(i)}>
              <span className="search-suggestion-art" data-artist={o.artist ? "" : undefined} aria-hidden="true">
                {o.art ? (
                  <Thumb url={o.art} size={44} referrerPolicy="no-referrer" />
                ) : (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round">
                    {o.artist ? (
                      <>
                        <circle cx="10.5" cy="10.5" r="6" />
                        <path d="m15 15 5 5" />
                      </>
                    ) : (
                      <>
                        <circle cx="8" cy="17.5" r="2.8" />
                        <path d="M10.8 17.5V5l7 2.6" />
                      </>
                    )}
                  </svg>
                )}
              </span>
              <span className="search-suggestion-text">
                <b>{o.name}</b>
                <span>{o.sub}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <ArriveContext value={arrive}>{children}</ArriveContext>
    </div>
  );
}
