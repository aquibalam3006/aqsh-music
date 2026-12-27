import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Logo } from "@/components/ui/Logo";
import { getViewer } from "@/server/auth";
import { LoginForm } from "../_components/SessionForms";

export const metadata: Metadata = { title: "Sign in" };

const NOTICES: Record<string, string> = {
  "not-admin": "That account is not an admin. Sign in with an admin account.",
};

async function Login({ searchParams }: { searchParams: PageProps<"/admin/login">["searchParams"] }) {
  const viewer = await getViewer();
  if (viewer.kind === "user" && viewer.admin) redirect("/admin");
  const { error } = await searchParams;
  return <LoginForm notice={typeof error === "string" ? NOTICES[error] : undefined} />;
}

export default function LoginPage({ searchParams }: PageProps<"/admin/login">) {
  return (
    <main className="admin-login">
      <div className="admin-panel">
        <Logo className="admin-logo" />
        <div>
          <h1>AQSH admin</h1>
          <p>Sign in to manage the music library.</p>
        </div>
        <Suspense fallback={<div className="admin-skeleton" style={{ height: 180 }} />}>
          <Login searchParams={searchParams} />
        </Suspense>
      </div>
    </main>
  );
}
