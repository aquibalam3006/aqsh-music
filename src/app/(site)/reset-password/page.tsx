import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AuthShell, FormSkeleton, Notice } from "@/components/account/AccountShell";
import { NewPasswordForm } from "@/components/account/AccountForms";
import { getAccount, hasRecoverySession } from "@/server/accounts";

export const metadata: Metadata = { title: "Choose a new password", robots: { index: false } };

/** Reached from a reset email (via /auth/confirm, which starts a short recovery session). */
async function Reset() {
  const session = await getAccount();
  if (!session) {
    return (
      <>
        <Notice tone="error">This reset link has expired or was already used.</Notice>
        <p className="account-foot">
          <Link href="/forgot-password" className="account-link">
            Request a new link
          </Link>
        </p>
      </>
    );
  }
  // Signed in normally (not from an email link): changing the password needs the current one.
  if (!(await hasRecoverySession(session.db))) redirect("/account/password");
  return (
    <>
      <p className="account-intro">For {session.account.email}</p>
      <NewPasswordForm recovering />
    </>
  );
}

export default function ResetPasswordPage() {
  return (
    <AuthShell title="Choose a new password">
      <Suspense fallback={<FormSkeleton />}>
        <Reset />
      </Suspense>
    </AuthShell>
  );
}
