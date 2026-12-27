"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { ArtworkImage } from "@/components/ui/ArtworkImage";
import type { Artwork } from "@/data/artworks";

/** What a tile shows: two artworks with the same signature look the same. */
const look = (a: Artwork) => a.src ?? `${a.motif}|${a.palette.join(",")}`;

/** Crossfade length (ms); matches .tile-art-incoming in globals.css. */
const FADE_MS = 900;

type Props = {
  artwork: Artwork;
  index: number;
  sizes: string;
  priority: boolean;
};

/**
 * A collage tile's artwork (Phase 5.3). When the artwork changes (the default hero becoming the
 * listener's own, or the other way round), the new one is laid over the old and fades in once it
 * has loaded, so a tile never flashes empty and never changes size. Tiles start a little apart,
 * like the entrance. With no change pending it renders exactly what it always did.
 */
export function TileArt({ artwork, index, sizes, priority }: Props) {
  const [shown, setShown] = useState(artwork);
  const [incoming, setIncoming] = useState<Artwork | null>(null);
  const [ready, setReady] = useState(false);

  // A new artwork while another is still fading in replaces the one fading in.
  if (look(artwork) !== look(incoming ?? shown)) {
    if (look(artwork) === look(shown)) setIncoming(null);
    else setIncoming(artwork);
    setReady(false);
  } else if (!incoming && artwork !== shown) {
    setShown(artwork); // same look, new details (title, track): no fade needed
  }

  // Generated art is ready at once; a real image when it has loaded.
  const isReady = ready || (incoming !== null && !incoming.src);

  // Once faded in, it becomes the tile's artwork and the old layer goes.
  const delay = ((index * 37) % 11) * 55;
  useEffect(() => {
    if (!incoming || !isReady) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const t = setTimeout(() => {
      setShown(incoming);
      setIncoming(null);
    }, reduced ? 0 : delay + FADE_MS + 50);
    return () => clearTimeout(t);
  }, [incoming, isReady, delay]);

  return (
    <>
      <ArtworkImage key={look(shown)} artwork={shown} sizes={sizes} priority={priority} />
      {incoming ? (
        <span
          className="tile-art-incoming"
          data-ready={isReady || undefined}
          style={{ "--swap-delay": `${delay}ms` } as CSSProperties}
        >
          <ArtworkImage key={look(incoming)} artwork={incoming} sizes={sizes} onLoad={() => setReady(true)} />
        </span>
      ) : null}
    </>
  );
}
