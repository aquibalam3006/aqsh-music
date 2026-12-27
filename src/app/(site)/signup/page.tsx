import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { AuthShell, FormSkeleton } from "@/components/account/AccountShell";
import { SignUpForm } from "@/components/account/AccountForms";
import { safeNext } from "@/lib/account-validation";
import { getViewer } from "@/server/auth";

export const metadata: Metadata = { title: "Create an account", robots: { index: false } };

async function SignUp({ searchParams }: { searchParams: PageProps<"/signup">["searchParams"] }) {
  const params = await searchParams;
  const next = safeNext(params.next);
  const viewer = await getViewer();
  if (viewer.kind === "user") redirect(next);
  return (
    <>
      <SignUpForm next={next} />
      <p className="account-foot">
        <span>
          Already have an account?{" "}
          <Link href={next === "/account" ? "/login" : `/login?next=${encodeURIComponent(next)}`} className="account-link">
            Sign in
          </Link>
        </span>
      </p>
    </>
  );
}

export default function SignUpPage({ searchParams }: PageProps<"/signup">) {
  return (
    <AuthShell title="Create an account" intro="Pick a name and a username, confirm your email, and you're in.">
      <Suspense fallback={<FormSkeleton fields={4} />}>
        <SignUp searchParams={searchParams} />
      </Suspense>
    </AuthShell>
  );
}
