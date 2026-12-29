"use client";

import Link from "next/link";
import { useLibrary } from "@/components/player/LibraryProvider";

/** "Create an account", only for visitors known to be signed out: it never flashes up for a listener who is signed in. */
export function SignUpLink() {
  const { status, signedIn } = useLibrary();
  if (status !== "ready" || signedIn) return null;
  return <Link href="/signup">Create an account</Link>;
}
