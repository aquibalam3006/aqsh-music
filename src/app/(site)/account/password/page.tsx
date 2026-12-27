import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthShell, FormSkeleton } from "@/components/account/AccountShell";
import { NewPasswordForm } from "@/components/account/AccountForms";
import { hasRecoverySession, requireAccount } from "@/server/accounts";

export const metadata: Metadata = { title: "Change password", robots: { index: false } };

async function ChangePassword() {
  const { db } = await requireAccount("/account/password");
  return <NewPasswordForm recovering={await hasRecoverySession(db)} />;
}

export default function ChangePasswordPage() {
  return (
    <AuthShell title="Change password">
      <Suspense fallback={<FormSkeleton fields={3} />}>
        <ChangePassword />
      </Suspense>
    </AuthShell>
  );
}
