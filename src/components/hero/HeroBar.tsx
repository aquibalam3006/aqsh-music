"use client";

import gsap from "gsap";
import { useLayoutEffect, useRef } from "react";
import type { Artwork } from "@/data/artworks";
import { Chars } from "@/components/ui/Chars";

type Props = {
  current: Artwork;
  onPrev: () => void;
  onNext: () => void;
};

/**
 * Bottom edge of the hero: current title at left, Prev / Next at right.
 * When the current artwork changes (including live while the sphere turns),
 * the new title reveals letter by letter, as on the reference.
 */
export function HeroBar({ current, onPrev, onNext }: Props) {
  const titleRef = useRef<HTMLParagraphElement>(null);
  const mounted = useRef(false);

  useLayoutEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    const p = titleRef.current;
    // The entrance animation reveals the first title itself.
    if (!p || p.closest("[data-intro]") || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const targets = p.querySelectorAll("[data-title] [data-char], [data-meta]");
    const tween = gsap.fromTo(targets, { opacity: 0 }, { opacity: 1, duration: 0.35, stagger: 0.02, ease: "power1.out", clearProps: "opacity" });
    return () => {
      tween.kill();
      gsap.set(targets, { clearProps: "opacity" });
    };
  }, [current.id]);

  return (
    <div className="hero-bar edge-grid absolute inset-x-0 bottom-(--player-h) z-1101 items-end pb-[13px] max-md:items-center max-md:pb-[env(safe-area-inset-bottom)]">
      <p ref={titleRef} aria-live="polite" aria-atomic="true" className="col-title edge-cell-bottom truncate">
        {/* Shown while the current artwork is "playing" (see useArtworkHover). */}
        <span aria-hidden="true" className="eq hero-eq">
          <i />
          <i />
          <i />
        </span>
        <span className="sr-only">{current.title}</span>
        <span aria-hidden="true" data-title="">
          <Chars text={current.title} />
        </span>
        <span data-meta="" data-reveal="" className="text-muted max-md:sr-only">
          {/* A listener's song (Phase 5.3) also names its artist; the default artwork is the site's own. */}
          {" "}· {current.artist ? `${current.artist} · ` : ""}{current.kind}{current.year ? ` · ${current.year}` : ""}
        </span>
      </p>
      <div className="col-nav edge-cell-bottom">
        <button type="button" onClick={onPrev} data-control="" data-reveal="" className="edge-link text-left max-md:min-h-11">
          Prev
        </button>
      </div>
      <div className="col-end edge-cell-bottom">
        <button type="button" onClick={onNext} data-control="" data-reveal="" className="edge-link text-left max-md:min-h-11">
          Next
        </button>
      </div>
    </div>
  );
}
