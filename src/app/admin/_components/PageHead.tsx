import Link from "next/link";
import type { ReactNode } from "react";

export function PageHead({ title, sub, crumbs, children }: { title: string; sub?: ReactNode; crumbs?: { href: string; label: string }[]; children?: ReactNode }) {
  return (
    <header className="admin-page-head">
      <div>
        {crumbs && (
          <div className="admin-crumbs">
            {crumbs.map((c) => (
              <span key={c.href}>
                <Link href={c.href}>{c.label}</Link> /{" "}
              </span>
            ))}
          </div>
        )}
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {children && <div className="admin-actions">{children}</div>}
    </header>
  );
}

export const Skeleton = ({ height = 160 }: { height?: number }) => <div className="admin-skeleton" style={{ height }} aria-busy="true" aria-label="Loading" />;

/** Run a page loader; a database failure becomes a visible message instead of a crash. */
export async function loadOrError<T>(load: () => Promise<T>): Promise<{ ok: true; data: T } | { ok: false; message: string }> {
  try {
    return { ok: true, data: await load() };
  } catch (e) {
    // Next's redirect/notFound are errors too and must propagate.
    if (e && typeof e === "object" && "digest" in e) throw e;
    console.error("[admin] load failed", e);
    return { ok: false, message: e instanceof Error ? e.message : "Something went wrong loading this page." };
  }
}

export const LoadError = ({ message }: { message: string }) => (
  <div className="admin-msg error" role="alert">
    {message}
  </div>
);
