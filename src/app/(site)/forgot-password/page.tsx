import type { Metadata } from "next";
import Link from "next/link";
import { AuthShell } from "@/components/account/AccountShell";
import { ForgotPasswordForm } from "@/components/account/AccountForms";

export const metadata: Metadata = { title: "Reset your password", robots: { index: false } };

export default function ForgotPasswordPage() {
  return (
    <AuthShell title="Reset your password" intro="Enter your account's email and we'll send you a link to choose a new password.">
      <ForgotPasswordForm />
      <p className="account-foot">
        <Link href="/login" className="account-link account-link-muted">
          Back to sign in
        </Link>
      </p>
    </AuthShell>
  );
}
