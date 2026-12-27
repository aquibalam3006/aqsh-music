"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/admin", label: "Library", match: (p: string) => p === "/admin" || (p.startsWith("/admin/songs/") && p !== "/admin/songs/new") },
  { href: "/admin/songs/new", label: "New song", match: (p: string) => p === "/admin/songs/new" },
  { href: "/admin/artists", label: "Artists", match: (p: string) => p.startsWith("/admin/artists") },
  { href: "/admin/albums", label: "Albums", match: (p: string) => p.startsWith("/admin/albums") },
];

/** The links without a current page: the prerendered fallback while the path streams in. */
export function NavLinks({ path = "" }: { path?: string }) {
  return (
    <nav className="admin-nav" aria-label="Admin">
      {LINKS.map((l) => (
        <Link key={l.href} href={l.href} aria-current={l.match(path) ? "page" : undefined}>
          {l.label}
        </Link>
      ))}
    </nav>
  );
}

export function AdminNav() {
  return <NavLinks path={usePathname()} />;
}
