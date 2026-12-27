"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { site } from "@/config/site";
import type { Artwork } from "@/data/artworks";
import { layoutCollage } from "@/lib/collage";
import { withSongs, type HeroTile } from "@/lib/taste";
import { usePlayer } from "@/components/player/PlayerProvider";
import { CursorCaption } from "./CursorCaption";
import { FloatingCollage } from "./FloatingCollage";
import { HeroBar } from "./HeroBar";
import { createPointerState, type PointerState } from "./pointer";
import { useArtworkHover } from "./useArtworkHover";
import { useCollageSphere } from "./useCollageSphere";
import { useFloatingArtwork } from "./useFloatingArtwork";
import { useHeroIntro } from "./useHeroIntro";
import { usePersonalHero } from "./usePersonalHero";

type Props = {
  artworks: readonly Artwork[];
  /** Index of the artwork shown dominant on first load. */
  initial?: number;
};

/** Wait after the entrance before the listener's top song comes forward (ms): the crossfade first. */
const BRING_FORWARD_DELAY = 1100;

/** Full-screen landing hero: a floating artwork universe with one dominant piece. */
export function Hero({ artworks: defaults, initial = 0 }: Props) {
  // Phase 5.2: an eligible listener's own artwork and atmosphere, in the same 28 slots (same
  // order and ratios), so the composition never changes. Everyone else: the default artworks.
  const personal = usePersonalHero(defaults.length);
  // Everyone else also sees the site's own uploads, newest first, among the default artworks.
  const player = usePlayer();
  const { playQueue, toggle: togglePlayer, uploads } = player;
  const artworks = useMemo(() => personal?.artworks ?? withSongs(defaults, uploads), [personal, defaults, uploads]);
  const count = artworks.length;
  const first = Math.min(Math.max(initial, 0), count - 1);
  const [selected, setSelected] = useState(first);
  // Server render and first frame only: from then on useCollageSphere places the tiles.
  const placements = useMemo(() => layoutCollage(count, first), [count, first]);
  const heroRef = useRef<HTMLElement>(null);
  const skipIntro = useHeroIntro(heroRef);
  const captionRef = useRef<HTMLDivElement>(null);
  // Mouse state shared by the motion hooks; mutated in place, never rendered.
  const pointer = useRef<PointerState>(createPointerState());
  const { togglePlay, setPlaying } = useArtworkHover({ heroRef, captionRef, pointer, artworks, selected });
  const currentSongId = player.current?.id ?? null;
  /** The site player's tracks for the listener's song tiles, in collage order (Phase 5.3). */
  const songTracks = useMemo(() => (artworks as readonly HeroTile[]).flatMap((t) => (t.track ? [t.track] : [])), [artworks]);

  // Browsing during the entrance finishes it first, so the collage travels from its settled state.
  // Clicking the dominant artwork plays / pauses it; any other artwork is brought forward.
  // Whether the visitor has browsed yet: the personal top pick comes forward only if they haven't.
  const browsed = useRef(false);
  const select = useCallback(
    (index: number) => {
      browsed.current = true;
      skipIntro();
      if (index !== selected) setSelected(index);
      else {
        // A listener's song tile plays the real song in the site player; other artwork keeps the
        // visual play state it always had.
        const track = (artworks[index] as HeroTile).track;
        if (!track) togglePlay(index);
        else if (currentSongId === track.id) togglePlayer();
        else playQueue(songTracks, songTracks.indexOf(track), true);
      }
    },
    [skipIntro, selected, togglePlay, artworks, currentSongId, togglePlayer, playQueue, songTracks],
  );
  const step = useCallback(
    (delta: number) => {
      browsed.current = true;
      skipIntro();
      setSelected((i) => (i + delta + count) % count);
    },
    [count, skipIntro],
  );

  // Hook order matters: the sphere writes tile transforms each frame before the float reads them.
  const scene = useCollageSphere({
    heroRef,
    count,
    initial: first,
    selected,
    onNearest: setSelected,
    onStep: step,
    onInteract: () => {
      browsed.current = true;
      skipIntro();
    },
  });

  // A song tile in front shows the play state of the site player: playing only while that song plays.
  const nowPlaying = player.playing ? currentSongId : null;
  useEffect(() => {
    const tile = artworks[selected] as HeroTile | undefined;
    if (tile?.track) setPlaying(nowPlaying === tile.track.id ? selected : null);
  }, [artworks, selected, nowPlaying, setPlaying]);

  // Bring the listener's best-matching song forward once the entrance has finished and the new
  // artwork has had time to fade in, the way Next would, unless they've already started browsing.
  const personalInitial = personal?.initial ?? null;
  useEffect(() => {
    const hero = heroRef.current;
    if (personalInitial === null || !hero) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const bringForward = () => {
      timer = setTimeout(() => {
        if (!browsed.current) setSelected(personalInitial);
      }, BRING_FORWARD_DELAY);
    };
    const watch = new MutationObserver(() => {
      if (hero.dataset.intro !== undefined) return;
      watch.disconnect();
      bringForward();
    });
    if (hero.dataset.intro === undefined) bringForward();
    else watch.observe(hero, { attributes: true, attributeFilter: ["data-intro"] });
    return () => {
      watch.disconnect();
      clearTimeout(timer);
    };
  }, [personalInitial]);

  // The music mood tints the fog and the accent (hover light, rim, play marks). The colours are
  // registered properties (globals.css), so they glide from the default look to the mood's.
  const atmosphere = personal?.atmosphere ?? null;
  const atmosphereStyle = atmosphere
    ? ({
        "--atm-shade": `rgb(${atmosphere.shade})`,
        "--atm-glow": `rgb(${atmosphere.glow} / ${atmosphere.glowAlpha})`,
        "--mood-accent": atmosphere.accent,
      } as CSSProperties)
    : undefined;
  // The cursor caption sits outside the section (above the header): give it the accent too.
  const accent = atmosphere?.accent ?? null;
  useEffect(() => {
    const caption = captionRef.current;
    if (!caption) return;
    if (accent) {
      caption.dataset.atmosphere = "";
      caption.style.setProperty("--mood-accent", accent);
    } else {
      delete caption.dataset.atmosphere;
      caption.style.removeProperty("--mood-accent");
    }
  }, [accent]);
  useFloatingArtwork(heroRef, scene, pointer);

  // Arrow keys browse the collage, unless the user is typing somewhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable]")) return;
      if (e.key === "ArrowRight") step(1);
      else if (e.key === "ArrowLeft") step(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step]);

  const current = artworks[selected];
  if (!current) return null;

  return (
    <>
      <section
        ref={heroRef}
        aria-label="Selected work"
        data-intro="pending"
        data-hero={personal ? personal.mode : undefined}
        data-atmosphere={atmosphere?.name}
        style={atmosphereStyle}
        className="relative isolate h-dvh w-full overflow-hidden"
      >
        <h1 className="sr-only">
          {site.name} — {site.role}
        </h1>
        {personal ? <p className="sr-only">Personalized for you. {personal.summary}</p> : null}
        {/* Fog sits first so every artwork tile stacks above it. */}
        <div aria-hidden="true" className="hero-fog" data-reveal="">
          {/* The mood's fog fades in over the default one (Phase 5.3). */}
          {atmosphere ? <div className="hero-atmosphere" /> : null}
        </div>
        <FloatingCollage
          artworks={artworks}
          placements={placements}
          selected={selected}
          onSelect={select}
        />
        {/* Images dissolve into the charcoal background under the header and the bottom bar. */}
        <div aria-hidden="true" className="edge-fade edge-fade-top" />
        <div aria-hidden="true" className="edge-fade edge-fade-bottom" />
        <HeroBar current={current} onPrev={() => step(-1)} onNext={() => step(1)} />
      </section>
      {/* Outside the section so it layers above the fixed header. */}
      <CursorCaption ref={captionRef} />
    </>
  );
}
