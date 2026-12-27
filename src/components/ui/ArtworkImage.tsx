import Image from "next/image";
import type { CSSProperties } from "react";
import { isStorageImage } from "./Thumb";
import type { Artwork, Motif, Palette } from "@/data/artworks";

/** Layered gradients that stand in for real artwork until `src` is set. */
function motifBackground(motif: Motif, [bg, mid, hi]: Palette): string {
  switch (motif) {
    case "vinyl":
      // Record with grooves and a label, lit from the upper left.
      return `radial-gradient(circle at 50% 50%, ${bg} 0 2%, ${hi} 2.5% 12%, ${bg} 12.5% 14%, ${mid}cc 14.5% 15%, ${bg} 15.5% 22%, ${mid}88 22.5% 23%, ${bg} 23.5% 30%, ${mid}66 30.5% 31%, ${bg} 31.5% 44%, transparent 44.5%), radial-gradient(ellipse at 30% 25%, ${mid}aa, transparent 60%), ${bg}`;
    case "waveform":
      // Equaliser bars in a soft band across the middle.
      return `linear-gradient(180deg, ${bg} 24%, transparent 42%, transparent 58%, ${bg} 76%), repeating-linear-gradient(90deg, ${hi}aa 0 2px, transparent 2px 8px), radial-gradient(ellipse at 50% 50%, ${mid}, ${bg} 72%)`;
    case "bokeh":
      // Out-of-focus stage lights.
      return `radial-gradient(circle at 22% 38%, ${hi}99 0 3%, transparent 5%), radial-gradient(circle at 63% 28%, ${hi}66 0 5%, transparent 7%), radial-gradient(circle at 80% 62%, ${mid} 0 6%, transparent 8%), radial-gradient(circle at 40% 70%, ${hi}44 0 4%, transparent 6%), radial-gradient(circle at 52% 46%, ${mid}55 0 9%, transparent 11%), radial-gradient(ellipse at 50% 60%, ${mid}88, ${bg} 75%)`;
    case "silhouette":
      // Artist head and shoulders against a soft backlight.
      return [
        `radial-gradient(circle at 50% 40%, ${bg} 0 12%, transparent 12.5%)`, // head
        `radial-gradient(circle at 50% 40%, transparent 0 12.4%, ${hi}66 13%, transparent 15.5%)`, // rim light
        `radial-gradient(ellipse 3% 11% at 50% 63%, ${bg} 0 98%, transparent 100%)`, // neck
        `radial-gradient(ellipse 34% 30% at 50% 102%, ${bg} 0 98%, transparent 100%)`, // shoulders
        `radial-gradient(circle at 50% 42%, ${hi}99 0%, ${mid} 30%, ${bg} 74%)`, // backlight
      ].join(", ");
    case "orb":
      return `radial-gradient(circle at 50% 56%, ${hi} 0%, ${mid} 17%, transparent 45%), radial-gradient(ellipse at 50% 125%, ${mid}88, transparent 60%), ${bg}`;
    case "horizon":
      return `radial-gradient(ellipse 70% 22% at 50% 60%, ${hi}bb, transparent 70%), linear-gradient(180deg, ${mid} 0%, ${hi}55 57%, ${bg} 61%, ${bg} 100%)`;
    case "haze":
      return `radial-gradient(ellipse at 24% 30%, ${mid} 0%, transparent 56%), radial-gradient(ellipse at 78% 74%, ${hi}99 0%, transparent 48%), ${bg}`;
    case "beam":
      return `linear-gradient(104deg, transparent 36%, ${hi}99 48%, transparent 60%), radial-gradient(ellipse at 50% -10%, ${mid}, transparent 72%), ${bg}`;
    case "split":
      return `radial-gradient(circle at 70% 32%, ${hi} 0 9%, transparent 9.5%), linear-gradient(158deg, ${mid} 0%, ${bg} 68%)`;
  }
}

type Props = {
  artwork: Artwork;
  /** next/image `sizes` hint; only used when the artwork has a real `src`. */
  sizes?: string;
  priority?: boolean;
  className?: string;
  /** Called once the real image has loaded (generated art is ready at once). */
  onLoad?: () => void;
};

/** Artwork image that fills its parent. Falls back to generated art when there's no `src`. */
export function ArtworkImage({ artwork, sizes = "40vw", priority, className = "", onLoad }: Props) {
  if (artwork.src) {
    return (
      <Image
        src={artwork.src}
        alt=""
        fill
        sizes={sizes}
        priority={priority}
        onLoad={onLoad}
        // Spotify and YouTube artwork stays as their servers send it (as in Thumb).
        {...(artwork.src.startsWith("/") || isStorageImage(artwork.src) ? {} : { unoptimized: true, referrerPolicy: "no-referrer" as const })}
        className={`object-cover ${className}`}
      />
    );
  }
  const style: CSSProperties = { background: motifBackground(artwork.motif, artwork.palette) };
  return <span aria-hidden="true" className={`artwork-generated ${className}`} style={style} />;
}
