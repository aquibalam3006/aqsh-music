import type { ReactNode } from "react";
import { Logo } from "@/components/ui/Logo";
import "./account.css";

/**
 * Page frame for sign-in and account pages: one narrow column under the
 * header; lists (`wide`) get a wider one. Signed-in pages are reached from the
 * profile menu, the profile page and Settings.
 */
export function AccountShell({
  title,
  intro,
  children,
  wide,
  className,
}: {
  /** Left out where the page brings its own heading. */
  title?: string;
  intro?: ReactNode;
  children: ReactNode;
  wide?: boolean;
  className?: string;
}) {
  return (
    <main className="account-page">
      <div className={`account-card${className ? ` ${className}` : ""}`} data-wide={wide ? "" : undefined}>
        {title && (
          <div className="account-head">
            <h1 className="account-title">{title}</h1>
            {intro && <p className="account-intro">{intro}</p>}
          </div>
        )}
        {children}
      </div>
    </main>
  );
}

/** Signing in, signing up and passwords: the logo on one side, the form on the other (above it on phones). */
export function AuthShell({ title, intro, children }: { title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <main className="account-page auth-page">
      <div className="auth-card">
        <div className="auth-brand" aria-hidden="true">
          <Logo className="auth-logo" sizes="(max-width: 820px) 100px, 300px" />
          <p>Your songs, playlists and people, in one place.</p>
        </div>
        <div className="auth-main">
          <div className="account-head">
            <h1 className="account-title">{title}</h1>
            {intro && <p className="account-intro">{intro}</p>}
          </div>
          {children}
        </div>
      </div>
    </main>
  );
}

/** Shown while the dynamic part of an account page loads. */
export function FormSkeleton({ fields = 2 }: { fields?: number }) {
  return (
    <div className="account-skeleton" aria-busy="true" aria-label="Loading">
      {Array.from({ length: fields + 1 }, (_, i) => (
        <span key={i} />
      ))}
    </div>
  );
}

/** A one-off message from the URL (e.g. after signing out). */
export function Notice({ tone = "ok", children }: { tone?: "ok" | "error"; children: ReactNode }) {
  return (
    <p className="account-msg" data-tone={tone} role={tone === "error" ? "alert" : "status"}>
      {children}
    </p>
  );
}
