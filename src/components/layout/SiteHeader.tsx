import Link from "next/link";
import { Suspense } from "react";
import { site } from "@/config/site";
import { Logo } from "@/components/ui/Logo";
import { ProfileButton } from "@/components/ui/ProfileButton";
import { ActiveNavList } from "./ActiveNavList";
import { NavList } from "./NavList";

/**
 * Fixed bar across the top:
 * the logo at top left, text navigation and the profile icon at top right.
 */
export function SiteHeader() {
  return (
    <header data-site-header="" className="site-header">
      <div className="site-header-brand">
        <Link
          href="/"
          aria-label={`${site.name}, ${site.role} — home`}
          data-brand=""
          className="edge-link"
        >
          <span data-char="" data-reveal="">
            <Logo className="brand-logo" />
          </span>
        </Link>
      </div>

      <nav aria-label="Main" className="site-header-nav">
        {/* With cacheComponents, usePathname can suspend; fall back to links without the active dot. */}
        <Suspense fallback={<NavList items={site.nav} activeHref={null} />}>
          <ActiveNavList items={site.nav} />
        </Suspense>
      </nav>

      {/* Song search (Discover). Signed-out visitors sign in first and come back to it. */}
      <Link href="/account/discover" prefetch={false} aria-label="Search songs" title="Search songs" data-reveal="" className="edge-link site-header-search">
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-[1.6em]" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round">
          <circle cx="10.5" cy="10.5" r="7" />
          <path d="M15.8 15.8 21.5 21.5" />
        </svg>
        <span>Search</span>
      </Link>
      <ProfileButton />
    </header>
  );
}
