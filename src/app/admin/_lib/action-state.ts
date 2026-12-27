/** Result of an admin Server Action, rendered by the form that submitted it. */
export type ActionState = {
  status: "idle" | "ok" | "error";
  message?: string;
  fieldErrors?: Record<string, string>;
  /** Changes on every submission, so the same message can show again. */
  at?: number;
};

export const idle: ActionState = { status: "idle" };
