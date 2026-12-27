"use client";

import { useActionState, useRef, useState } from "react";
import type { ActionState } from "../_lib/action-state";
import { idle } from "../_lib/action-state";
import { FormMessage, SubmitButton } from "./ui";

/**
 * Delete with confirmation: a modal that names what will be lost and asks
 * for the record's slug to be typed. The server checks the slug again.
 */
export function DeleteDialog({
  action,
  slug,
  what,
  consequences,
  buttonLabel = "Delete…",
}: {
  action: (prev: ActionState, fd: FormData) => Promise<ActionState>;
  slug: string;
  what: string;
  consequences: string;
  buttonLabel?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [state, formAction] = useActionState(action, idle);
  const [typed, setTyped] = useState("");
  return (
    <>
      <button type="button" className="admin-btn danger" onClick={() => dialog.current?.showModal()}>
        {buttonLabel}
      </button>
      <dialog ref={dialog} className="admin-dialog" aria-labelledby="delete-title" onClose={() => setTyped("")}>
        <form action={formAction}>
          <h2 id="delete-title">Delete {what}?</h2>
          <p>{consequences} This can&apos;t be undone.</p>
          <FormMessage state={state} />
          <label className="admin-field">
            <span>
              Type <code>{slug}</code> to confirm
            </span>
            <input className="admin-input" name="confirm" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} autoCapitalize="off" />
          </label>
          <div className="admin-actions mt-4">
            <SubmitButton className="danger" pendingLabel="Deleting…" disabled={typed.trim() !== slug}>
              Delete permanently
            </SubmitButton>
            <button type="button" className="admin-btn ghost" onClick={() => dialog.current?.close()}>
              Cancel
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
