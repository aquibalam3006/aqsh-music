"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { signOut } from "@/app/(site)/_account/actions";
import { useLibrary } from "@/components/player/LibraryProvider";
import { Avatar } from "./Avatar";

const SIGNED_IN = [
  { href: "/account/details", label: "Account" },
  { href: "/account", label: "Profile" },
  { href: "/download", label: "Download" },
  { href: "/account/settings", label: "Settings" },
] as const;
const GUEST = [
  { href: "/login", label: "Log in" },
  { href: "/signup", label: "Sign up" },
  { href: "/download", label: "Download" },
] as const;

/**
 * The profile icon and its menu. Who is signed in comes from the library in the browser, so the
 * header, and the landing page with it, stay static. Without scripts the icon is a plain link to
 * the account.
 */
export function ProfileButton() {
  const { signedIn, me } = useLibrary();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLAnchorElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const items = [...(box.current?.querySelectorAll<HTMLElement>(".profile-menu a, .profile-menu button") ?? [])];
      const at = items.indexOf(document.activeElement as HTMLElement);
      items[(at + (e.key === "ArrowDown" ? 1 : at < 0 ? 0 : -1) + items.length) % items.length]?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const name = me?.name ?? me?.username ?? null;
  return (
    <div className="profile-box" ref={box}>
      <Link
        ref={button}
        href="/account"
        prefetch={false}
        role="button"
        aria-label="Account"
        title={name ?? "Account"}
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        data-profile=""
        data-reveal=""
        className="edge-link site-header-profile"
        onClick={(e) => {
          if (e.ctrlKey || e.metaKey || e.shiftKey) return;
          e.preventDefault();
          setOpen(!open);
        }}
        onKeyDown={(e) => {
          if (e.key !== " ") return;
          e.preventDefault();
          setOpen(!open);
        }}
      >
        {me?.avatarUrl ? (
          <Avatar url={me.avatarUrl} name={name ?? ""} size={36} />
        ) : (
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-[1.9em]" fill="none" stroke="currentColor" strokeWidth={1.25}>
            <circle cx="12" cy="12" r="10.5" pathLength={1} />
            <circle cx="12" cy="9.6" r="3.4" pathLength={1} />
            <path d="M5.6 19.1c1.5-2.6 3.8-3.9 6.4-3.9s4.9 1.3 6.4 3.9" pathLength={1} />
          </svg>
        )}
      </Link>
      {open && (
        <div id={menuId} className="profile-menu" role="group" aria-label="Account menu">
          {name && <p>{name}</p>}
          {(signedIn ? SIGNED_IN : GUEST).map((item) => (
            <Link key={item.href} href={item.href} prefetch={false} onClick={() => setOpen(false)}>
              {item.label}
            </Link>
          ))}
          {signedIn && (
            <form action={signOut}>
              <button type="submit">Log out</button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
