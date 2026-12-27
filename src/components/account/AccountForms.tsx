"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLibrary } from "@/components/player/LibraryProvider";
import { useActionState, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import {
  requestPasswordReset,
  resendConfirmation,
  signIn,
  signOut,
  signUp,
  updatePassword,
  updateProfile,
  verifyEmailCode,
} from "@/app/(site)/_account/actions";
import { idle, type AuthFormState } from "@/app/(site)/_account/form-state";
import { DISPLAY_NAME_MAX, EMAIL_MAX, PASSWORD_MIN, type FieldErrors } from "@/lib/account-validation";
import { USERNAME_MAX, USERNAME_MIN } from "@/lib/profile-validation";

// ---------------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------------

type FieldProps = {
  name: keyof FieldErrors;
  label: string;
  type?: "text" | "email" | "password";
  autoComplete: string;
  required?: boolean;
  defaultValue?: string;
  hint?: ReactNode;
  errors?: FieldErrors;
  minLength?: number;
  maxLength?: number;
  autoFocus?: boolean;
  inputMode?: "numeric";
  aside?: ReactNode;
};

export function Field({ name, label, type = "text", hint, errors, aside, ...input }: FieldProps) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const error = errors?.[name];
  const describedBy = [error && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(" ") || undefined;
  return (
    <div className="field">
      <div className="field-top">
        <label htmlFor={id} className="field-label">
          {label}
        </label>
        {type === "password" ? (
          <button
            type="button"
            className="account-toggle"
            aria-controls={id}
            aria-pressed={shown}
            onClick={() => setShown((s) => !s)}
          >
            {shown ? "Hide" : "Show"}
          </button>
        ) : (
          aside
        )}
      </div>
      <input
        id={id}
        name={name}
        type={type === "password" && shown ? "text" : type}
        className="field-input"
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        spellCheck={type === "text" ? undefined : false}
        autoCapitalize={type === "text" ? undefined : "none"}
        {...input}
      />
      {error && (
        <p id={`${id}-error`} className="field-error">
          {error}
        </p>
      )}
      {hint && !error && (
        <p id={`${id}-hint`} className="field-hint">
          {hint}
        </p>
      )}
    </div>
  );
}

export function Submit({ children, pending: pendingLabel, quiet }: { children: ReactNode; pending: string; quiet?: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      className={`account-btn${quiet ? " account-btn-quiet" : ""}`}
      disabled={pending}
      aria-disabled={pending}
      data-pending={pending ? "" : undefined}
    >
      {pending ? (
        <span>
          {pendingLabel}
          <span className="account-dots" aria-hidden="true">
            <i>.</i>
            <i>.</i>
            <i>.</i>
          </span>
        </span>
      ) : (
        children
      )}
    </button>
  );
}

/** The form-level message; errors take focus so screen readers and keyboards land on them. */
/**
 * "Sign in again", back to this same page afterwards. Shown when an action
 * finds the session has ended (signed out in another tab, expired, or ended
 * from another device). The return address is read when it's clicked, so it's
 * always the page the listener is on.
 */
export function SignInAgain() {
  const router = useRouter();
  // The session is gone: let the player's side know too (its save button is for signed-in listeners).
  const { refresh } = useLibrary();
  useEffect(() => {
    void refresh();
  }, [refresh]);
  return (
    <Link
      href="/login"
      prefetch={false}
      className="account-link"
      data-sign-in-again=""
      onClick={(e) => {
        e.preventDefault();
        router.push(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
      }}
    >
      Sign in again
    </Link>
  );
}

export function Message({ state }: { state: AuthFormState }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (state.status === "error") ref.current?.focus();
  }, [state.at, state.status]);
  if (state.status === "idle" || !state.message) return <div aria-live="polite" />;
  return (
    <p
      ref={ref}
      tabIndex={-1}
      className="account-msg"
      data-tone={state.status === "error" ? "error" : "ok"}
      role={state.status === "error" ? "alert" : "status"}
    >
      {state.message}
      {state.code === "signed-out" && (
        <>
          {" "}
          <SignInAgain />
        </>
      )}
    </p>
  );
}

/** <form> that marks itself busy while its action runs. */
export function BusyForm({ action, children, label }: { action: (fd: FormData) => void; children: ReactNode; label: string }) {
  return (
    <form action={action} className="account-form" noValidate aria-label={label}>
      <BusyMarker />
      {children}
    </form>
  );
}
function BusyMarker() {
  const { pending } = useFormStatus();
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const form = ref.current?.closest("form");
    if (form) form.setAttribute("aria-busy", String(pending));
  }, [pending]);
  return <span ref={ref} hidden />;
}

// ---------------------------------------------------------------------------
// Forms
// ---------------------------------------------------------------------------

/** What was typed when signing up (or in), sent along with the emailed code. Kept in this page's memory only. */
type Draft = { password: string; username?: string; displayName?: string };
const draftFrom = (fd: FormData): Draft => ({
  password: String(fd.get("password") ?? ""),
  username: String(fd.get("username") ?? ""),
  displayName: String(fd.get("displayName") ?? ""),
});

/** Type in the code from the confirmation email. */
function CodeForm({ email, next, draft }: { email: string; next: string; draft: Draft }) {
  const [state, action] = useActionState(verifyEmailCode, idle);
  return (
    <BusyForm action={action} label="Enter the code">
      <Message state={state} />
      <input type="hidden" name="email" value={email} />
      <input type="hidden" name="next" value={next} />
      <input type="hidden" name="password" value={draft.password} />
      <input type="hidden" name="username" value={draft.username ?? ""} />
      <input type="hidden" name="displayName" value={draft.displayName ?? ""} />
      <Field
        key={`c${state.at}`}
        name="code"
        label="Code"
        autoComplete="one-time-code"
        inputMode="numeric"
        maxLength={14}
        required
        errors={state.fieldErrors}
        hint="Not there within a few minutes? Check your spam folder."
        autoFocus
      />
      <div className="account-actions">
        <Submit pending="Confirming">Confirm</Submit>
      </div>
    </BusyForm>
  );
}

/** Sign in with email and password. An address that was never confirmed gets its code asked for here. */
export function SignInForm({ next }: { next: string }) {
  const [state, action] = useActionState(signIn, idle);
  const [draft, setDraft] = useState<Draft>({ password: "" });
  const submit = (fd: FormData) => {
    setDraft(draftFrom(fd));
    action(fd);
  };
  if (state.code === "unconfirmed" && state.values?.email) {
    return (
      <div className="account-form">
        <Message state={state} />
        <CodeForm email={state.values.email} next={next} draft={draft} />
        <ResendForm email={state.values.email} />
      </div>
    );
  }
  return (
    <BusyForm action={submit} label="Sign in">
      <Message state={state} />
      <input type="hidden" name="next" value={next} />
      <Field
        key={`e${state.at}`}
        name="email"
        label="Email"
        type="email"
        autoComplete="email"
        required
        maxLength={EMAIL_MAX}
        defaultValue={state.values?.email}
        errors={state.fieldErrors}
        autoFocus
      />
      <Field key={`p${state.at}`} name="password" label="Password" type="password" autoComplete="current-password" required errors={state.fieldErrors} />
      <div className="account-actions">
        <Submit pending="Signing in">Sign in</Submit>
        <Link href="/forgot-password" className="account-link account-link-muted">
          Forgot your password?
        </Link>
      </div>
    </BusyForm>
  );
}

export function SignUpForm({ next }: { next: string }) {
  const [state, action] = useActionState(signUp, idle);
  const [draft, setDraft] = useState<Draft>({ password: "" });
  const submit = (fd: FormData) => {
    setDraft(draftFrom(fd));
    action(fd);
  };
  if (state.code === "check-email") {
    return (
      <div className="account-form">
        <Message state={state} />
        {state.values?.email && <CodeForm email={state.values.email} next={next} draft={draft} />}
        {state.values?.email && <ResendForm email={state.values.email} />}
      </div>
    );
  }
  return (
    <BusyForm action={submit} label="Create account">
      <Message state={state} />
      <input type="hidden" name="next" value={next} />
      <div className="field-pair">
        <Field
          key={`n${state.at}`}
          name="displayName"
          label="Name"
          autoComplete="name"
          required
          maxLength={DISPLAY_NAME_MAX}
          defaultValue={state.values?.displayName}
          errors={state.fieldErrors}
          hint="Shown on your profile."
          autoFocus
        />
        <Field
          key={`u${state.at}`}
          name="username"
          label="Username"
          autoComplete="username"
          required
          maxLength={USERNAME_MAX + 1}
          defaultValue={state.values?.username}
          errors={state.fieldErrors}
          hint="Letters, numbers and _"
        />
      </div>
      <Field
        key={`e${state.at}`}
        name="email"
        label="Email"
        type="email"
        autoComplete="email"
        required
        maxLength={EMAIL_MAX}
        defaultValue={state.values?.email}
        errors={state.fieldErrors}
        hint="We'll send a code here to confirm it's yours."
      />
      <Field
        key={`p${state.at}`}
        name="password"
        label="Password"
        type="password"
        autoComplete="new-password"
        required
        minLength={PASSWORD_MIN}
        errors={state.fieldErrors}
        hint={`At least ${PASSWORD_MIN} characters. You'll sign in with this.`}
      />
      <Field key={`c${state.at}`} name="confirm" label="Repeat password" type="password" autoComplete="new-password" required errors={state.fieldErrors} />
      <div className="account-actions">
        <Submit pending="Creating account">Create account</Submit>
      </div>
    </BusyForm>
  );
}

export function ResendForm({ email }: { email: string }) {
  const [state, action] = useActionState(resendConfirmation, idle);
  return (
    <form action={action} className="account-form" aria-label="Send a new code">
      <input type="hidden" name="email" value={email} />
      {state.status !== "idle" && <Message state={state} />}
      <div className="account-actions">
        <Submit pending="Sending" quiet>
          Send a new code
        </Submit>
      </div>
    </form>
  );
}

export function ForgotPasswordForm() {
  // "Try again" remounts the form with a fresh state (no page reload: the music keeps playing).
  const [round, setRound] = useState(0);
  return <ForgotPasswordRound key={round} onAgain={() => setRound((r) => r + 1)} />;
}

function ForgotPasswordRound({ onAgain }: { onAgain: () => void }) {
  const [state, action] = useActionState(requestPasswordReset, idle);
  if (state.code === "sent") {
    return (
      <div className="account-form">
        <Message state={state} />
        <p className="account-intro">
          Didn&apos;t get it? Check your spam folder, or{" "}
          <button type="button" className="account-toggle account-link" onClick={onAgain}>
            try again
          </button>
          .
        </p>
      </div>
    );
  }
  return (
    <BusyForm action={action} label="Reset password">
      <Message state={state} />
      <Field
        key={`e${state.at}`}
        name="email"
        label="Email"
        type="email"
        autoComplete="email"
        required
        maxLength={EMAIL_MAX}
        defaultValue={state.values?.email}
        errors={state.fieldErrors}
        autoFocus
      />
      <div className="account-actions">
        <Submit pending="Sending">Send reset link</Submit>
      </div>
    </BusyForm>
  );
}

/** New password: after a reset email (`recovering`), or from the account page (needs the current one). */
export function NewPasswordForm({ recovering }: { recovering: boolean }) {
  const [state, action] = useActionState(updatePassword, idle);
  return (
    <BusyForm action={action} label="Set a new password">
      <Message state={state} />
      {!recovering && (
        <Field
          key={`cur${state.at}`}
          name="current"
          label="Current password"
          type="password"
          autoComplete="current-password"
          required
          errors={state.fieldErrors}
          autoFocus
        />
      )}
      <Field
        key={`p${state.at}`}
        name="password"
        label="New password"
        type="password"
        autoComplete="new-password"
        required
        minLength={PASSWORD_MIN}
        errors={state.fieldErrors}
        hint={`At least ${PASSWORD_MIN} characters. Other devices will be signed out.`}
        autoFocus={recovering}
      />
      <Field
        key={`c${state.at}`}
        name="confirm"
        label="Repeat new password"
        type="password"
        autoComplete="new-password"
        required
        errors={state.fieldErrors}
      />
      <div className="account-actions">
        <Submit pending="Saving">Save password</Submit>
        {!recovering && (
          <Link href="/account/settings" className="account-link account-link-muted">
            Cancel
          </Link>
        )}
      </div>
    </BusyForm>
  );
}

export function ProfileForm({ displayName, username }: { displayName: string | null; username?: string | null }) {
  const [state, action] = useActionState(updateProfile, idle);
  return (
    <BusyForm action={action} label="Profile">
      <Message state={state} />
      <Field
        key={`u${state.at}`}
        name="username"
        label="Username"
        autoComplete="username"
        maxLength={USERNAME_MAX + 1}
        defaultValue={state.values?.username ?? username ?? ""}
        errors={state.fieldErrors}
        hint={`${USERNAME_MIN}–${USERNAME_MAX} letters, numbers or underscores. Yours alone: no two listeners share one.`}
      />
      <Field
        key={`n${state.at}`}
        name="displayName"
        label="Name"
        autoComplete="nickname"
        maxLength={DISPLAY_NAME_MAX}
        defaultValue={state.values?.displayName ?? displayName ?? ""}
        errors={state.fieldErrors}
      />
      <div className="account-actions">
        <Submit pending="Saving">Save</Submit>
      </div>
    </BusyForm>
  );
}

export function SignOutForms() {
  return (
    <div className="account-actions">
      <form action={signOut}>
        <Submit pending="Signing out">Sign out</Submit>
      </form>
      <form action={signOut}>
        <input type="hidden" name="scope" value="global" />
        <Submit pending="Signing out" quiet>
          Sign out on all devices
        </Submit>
      </form>
    </div>
  );
}
