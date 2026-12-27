"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import type { ActionState } from "../_lib/action-state";

/** Labelled form field with hint and error, wired for screen readers. */
export function Field({
  label,
  name,
  error,
  hint,
  className = "",
  children,
}: {
  label: string;
  name: string;
  error?: string;
  hint?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className={`admin-field ${className}`}>
      <span>{label}</span>
      {children}
      {error ? (
        <span id={`${name}-error`} className="error" role="alert">
          {error}
        </span>
      ) : hint ? (
        <span id={`${name}-hint`} className="hint">
          {hint}
        </span>
      ) : null}
    </label>
  );
}

/** aria props for an input whose error is shown by <Field>. */
export const invalidProps = (name: string, error?: string) =>
  error ? { "aria-invalid": true as const, "aria-describedby": `${name}-error` } : {};

/** The result of the last submission. Announced politely; errors move focus here once. */
export function FormMessage({ state }: { state: ActionState }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.status === "error") ref.current?.focus();
  }, [state.at, state.status]);
  if (state.status === "idle" || !state.message) return <div aria-live="polite" />;
  return (
    <div ref={ref} tabIndex={-1} role={state.status === "error" ? "alert" : "status"} className={`admin-msg ${state.status === "error" ? "error" : "ok"}`}>
      {state.message}
    </div>
  );
}

export function SubmitButton({ children, pendingLabel, className = "primary", disabled }: { children: ReactNode; pendingLabel?: string; className?: string; disabled?: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={`admin-btn ${className}`} disabled={pending || disabled} aria-disabled={pending || disabled}>
      {pending ? (pendingLabel ?? "Saving…") : children}
    </button>
  );
}
