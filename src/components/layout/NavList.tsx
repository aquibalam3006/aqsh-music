import Link from "next/link";
import type { NavItem } from "@/config/site";

type Props = {
  items: readonly NavItem[];
  /** Href of the current page, or null when unknown (static fallback). */
  activeHref: string | null;
};

/** Text navigation in a row. The active item gets a small accent dot to its left. */
export function NavList({ items, activeHref }: Props) {
  return (
    <ul className="flex items-center">
      {items.map((item) => {
        const active = item.href === activeHref;
        return (
          <li key={item.href} data-reveal="">
            <Link
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={`edge-link ${active ? "is-active" : ""}`}
            >
              {item.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
