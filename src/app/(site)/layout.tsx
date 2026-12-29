import { Suspense, type ReactNode } from "react";
import { SiteFooter } from "@/components/layout/SiteFooter";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { LibraryProvider, LibraryRouteWatcher } from "@/components/player/LibraryProvider";
import { PlayerProvider } from "@/components/player/PlayerProvider";
import { SitePlayer } from "@/components/player/SitePlayer";

/**
 * The public site: fixed edge header over the page, and the music player on
 * the bottom edge. The player lives in this layout so playback continues
 * across pages. The listener's library (saved songs, preferences) sits next
 * to it for the same reason. The admin (/admin) has its own chrome.
 */
export default function SiteLayout({ children }: { children: ReactNode }) {
  return (
    <PlayerProvider>
      <LibraryProvider>
        <SiteHeader />
        {children}
        <Suspense fallback={null}>
          <SiteFooter />
        </Suspense>
        <Suspense fallback={null}>
          <SitePlayer />
        </Suspense>
        <Suspense fallback={null}>
          <LibraryRouteWatcher />
        </Suspense>
      </LibraryProvider>
    </PlayerProvider>
  );
}
