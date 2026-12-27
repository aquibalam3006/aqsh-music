import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AuthShell, FormSkeleton, Notice } from "@/components/account/AccountShell";
import { SignInForm } from "@/components/account/AccountForms";
import { safeNext } from "@/lib/account-validation";
import { getViewer } from "@/server/auth";

export const metadata: Metadata = { title: "Sign in", robots: { index: false } };

const NOTICES: Record<string, { tone: "ok" | "error"; text: string }> = {
  "signed-out": { tone: "ok", text: "You're signed out." },
  "signed-out-everywhere": { tone: "ok", text: "You're signed out on all your devices." },
  "link-expired": { tone: "error", text: "That link has expired or was already used. Sign in, or request a new link." },
  "link-other-browser": { tone: "ok", text: "If you just confirmed your email, it's done: sign in to continue." },
  "account-deleted": { tone: "ok", text: "Your account and everything in it have been deleted." },
};

async function SignIn({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const params = await searchParams;
  const next = safeNext(params.next);
  const viewer = await getViewer();
  if (viewer.kind === "user") redirect(next);
  const key = typeof params.notice === "string" ? params.notice : typeof params.error === "string" ? params.error : "";
  const notice = NOTICES[key];
  return (
    <>
      {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
      <SignInForm next={next} />
      <p className="account-foot">
        <span>
          New here?{" "}
          <Link href={next === "/account" ? "/signup" : `/signup?next=${encodeURIComponent(next)}`} className="account-link">
            Create an account
          </Link>
        </span>
      </p>
    </>
  );
}

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <AuthShell title="Sign in" intro="Welcome back. Use your email and password.">
      <Suspense fallback={<FormSkeleton />}>
        <SignIn searchParams={searchParams} />
      </Suspense>
    </AuthShell>
  );
}
