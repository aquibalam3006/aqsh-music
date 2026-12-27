"use client";

import { useActionState } from "react";
import { signIn, signOut } from "../actions";
import { idle } from "../_lib/action-state";
import { FormMessage, SubmitButton } from "./ui";

export function LoginForm({ notice }: { notice?: string }) {
  const [state, action] = useActionState(signIn, idle);
  return (
    <form action={action} className="grid gap-4">
      {notice && state.status === "idle" && <div className="admin-msg error" role="alert">{notice}</div>}
      <FormMessage state={state} />
      <label className="admin-field">
        <span>Email</span>
        <input className="admin-input" type="email" name="email" autoComplete="username" required autoFocus />
      </label>
      <label className="admin-field">
        <span>Password</span>
        <input className="admin-input" type="password" name="password" autoComplete="current-password" required />
      </label>
      <SubmitButton pendingLabel="Signing in…">Sign in</SubmitButton>
    </form>
  );
}

export function SignOutButton() {
  return (
    <form action={signOut}>
      <button type="submit" className="admin-btn ghost small">Sign out</button>
    </form>
  );
}
