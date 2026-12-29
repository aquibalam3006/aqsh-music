import Link from "next/link";

export const SCOPE_LABELS = [
  ["all", "All"],
  ["aqsh", "AQSH"],
  ["youtube", "YouTube"],
  ["spotify", "Spotify"],
  ["people", "People"],
] as const;

/** The filters under the search field. The search lives in the URL (?q=&in=), so results can be reloaded and shared. */
export function DiscoverChips({ q, scope, hide = [] }: { q: string; scope: string; hide?: string[] }) {
  return (
    <nav aria-label="Search in" className="discover-chips">
      {SCOPE_LABELS.filter(([id]) => !hide.includes(id)).map(([id, label]) => (
        <Link
          key={id}
          href={`/account/discover?${new URLSearchParams({ ...(q ? { q } : {}), ...(id === "all" ? {} : { in: id }) })}`}
          prefetch={false}
          aria-current={id === scope ? "true" : undefined}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
