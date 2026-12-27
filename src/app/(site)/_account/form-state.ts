import type { FieldErrors } from "@/lib/account-validation";

/** Result of an account Server Action, rendered by the form that submitted it. */
export type AuthFormState = {
  status: "idle" | "ok" | "error";
  message?: string;
  fieldErrors?: FieldErrors;
  /** Values to put back in the form after an error (never passwords). */
  values?: Record<string, string>;
  /** A follow-up the form can offer, e.g. resending a confirmation email. */
  code?: "check-email" | "unconfirmed" | "sent" | "signed-out";
  /** Id of a row the action created (e.g. a new playlist). */
  id?: string;
  /** Changes on every submission, so the same message shows again and inputs reset. */
  at?: number;
};

export const idle: AuthFormState = { status: "idle" };
