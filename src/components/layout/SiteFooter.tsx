"use client";

import { usePathname } from "next/navigation";
import { site } from "@/config/site";
import { RaisedWordmark } from "@/components/ui/Wordmark";
import "./site-footer.css";

/** Foot of every page but the home page, which carries the name inside its collage (FloatingCollage). */
export function SiteFooter() {
  if (usePathname() === "/") return null;
  const toTop = () => window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  return (
    <footer className="site-footer">
      <div className="site-footer-row">
        <p>© {site.name}. All rights reserved.</p>
        <button type="button" onClick={toTop}>
          Back to top
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 20V4M5 11l7-7 7 7" />
          </svg>
        </button>
      </div>
      <RaisedWordmark className="site-footer-word" />
    </footer>
  );
}
