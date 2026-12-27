"use client";

import { usePathname } from "next/navigation";
import type { NavItem } from "@/config/site";
import { NavList } from "./NavList";

/** NavList that marks the current route as active. */
export function ActiveNavList({ items }: { items: readonly NavItem[] }) {
  const pathname = usePathname();
  const active =
    items.find((item) =>
      item.href === "/" ? pathname === "/" : pathname.startsWith(item.href),
    )?.href ?? null;
  return <NavList items={items} activeHref={active} />;
}
