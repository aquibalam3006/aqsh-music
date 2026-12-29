import type { CSSProperties } from "react";
import type { Artwork } from "@/data/artworks";
import type { Placement } from "@/lib/collage";
import { Wordmark } from "@/components/ui/Wordmark";
import { TileArt } from "./TileArt";

type Props = {
  artworks: readonly Artwork[];
  placements: readonly Placement[];
  selected: number;
  onSelect: (index: number) => void;
};

/**
 * Artworks placed by the sphere projection, the selected one dominant at the
 * centre. Clicking a tile brings it to the front. The collage is hidden from
 * assistive tech: keyboard and screen-reader users browse the same items
 * through the hero's Prev / Next controls and live title.
 */
export function FloatingCollage({ artworks, placements, selected, onSelect }: Props) {
  return (
    <div className="collage" aria-hidden="true">
      {/* The name deep inside the sphere: every artwork floats in front of it. */}
      <div className="hero-word" data-reveal="">
        <Wordmark />
      </div>
      {artworks.map((artwork, i) => {
        const p = placements[i];
        if (!p) return null;
        const style = {
          "--ratio": artwork.ratio,
          // --ir (radial spread) and --is (scale) default to 1; the entrance animation tweens them.
          transform: `translate(calc(-50% + var(--Lx) * ${p.x} * var(--ir, 1)), calc(-50% + var(--Ly) * ${p.y} * var(--ir, 1))) scale(calc(${p.scale} * var(--is, 1)))`,
          zIndex: p.z,
        } as CSSProperties;
        return (
          <button
            key={artwork.id}
            type="button"
            tabIndex={-1}
            className="collage-tile"
            data-reveal=""
            data-index={i}
            data-current={i === selected || undefined}
            data-song={(artwork as { songId?: string }).songId}
            style={style}
            onClick={() => onSelect(i)}
          >
            <TileArt
              artwork={artwork}
              index={i}
              sizes="(max-width: 768px) 90vw, 45vw"
              priority={i === selected}
            />
          </button>
        );
      })}
    </div>
  );
}
