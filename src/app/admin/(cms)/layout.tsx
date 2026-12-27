import Link from "next/link";
import { Suspense } from "react";
import { Logo } from "@/components/ui/Logo";
import { requireAdmin } from "@/server/auth";
import { AdminNav, NavLinks } from "../_components/AdminNav";
import { SignOutButton } from "../_components/SessionForms";

async function Identity() {
  const { user } = await requireAdmin();
  return (
    <div className="admin-identity">
      <span className="text-xs text-muted">Signed in as</span>
      <span className="truncate text-sm" title={user.email}>{user.email}</span>
      <SignOutButton />
    </div>
  );
}

export default function CmsLayout({ children }: LayoutProps<"/admin">) {
  return (
    <div className="admin-shell">
      <aside className="admin-side">
        <Link href="/admin" aria-label="AQSH music admin" className="admin-brand">
          <Logo className="admin-logo" />
          <small>Music admin</small>
        </Link>
        <Suspense fallback={<NavLinks />}>
          <AdminNav />
        </Suspense>
        <Suspense fallback={<div className="admin-identity" />}>
          <Identity />
        </Suspense>
      </aside>
      <main className="admin-main">{children}</main>
    </div>
  );
}
