import type { Ref } from "react";

/**
 * The hover label that trails the mouse over the collage: title, then artist
 * and a tiny play / view mark. Text only, no box. Filled and positioned by
 * useArtworkHover through the DOM, so it never re-renders. Decorative for
 * assistive tech: the same title is announced by the hero bar.
 */
export function CursorCaption({ ref }: { ref: Ref<HTMLDivElement> }) {
  return (
    <div ref={ref} aria-hidden="true" className="cursor-caption">
      <span data-caption-title="" />
      <span className="cursor-caption-meta">
        <span data-caption-artist="" />
        <span className="cursor-caption-verb">
          <span className="cursor-caption-play" />
          <span className="eq">
            <i />
            <i />
            <i />
          </span>
          <span data-caption-verb="" />
        </span>
      </span>
    </div>
  );
}
