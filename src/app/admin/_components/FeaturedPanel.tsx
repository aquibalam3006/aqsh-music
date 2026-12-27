"use client";

import { useActionState, useState } from "react";
import { setFeatured, toggleFeatured } from "../actions";
import { idle } from "../_lib/action-state";
import { Field, FormMessage, SubmitButton } from "./ui";

export function FeaturedPanel({ songId, featured, order, isPublic }: { songId: string; featured: boolean; order: number | null; isPublic: boolean }) {
  const [state, action] = useActionState(setFeatured.bind(null, songId), idle);
  const [on, setOn] = useState(featured);
  const [value, setValue] = useState(order?.toString() ?? "");
  return (
    <form action={action} className="admin-panel grid gap-3">
      <h2>Featured</h2>
      <FormMessage state={state} />
      <label className="admin-check">
        <input type="checkbox" name="featured" checked={on} onChange={(e) => setOn(e.target.checked)} />
        Feature this song on the site
      </label>
      {on && (
        <Field label="Order" name="featuredOrder" error={state.fieldErrors?.featuredOrder} hint="1 shows first. Empty: newest first.">
          <input className="admin-input max-w-28" name="featuredOrder" inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value)} />
        </Field>
      )}
      {on && !isPublic && <p className="text-xs text-muted">It will appear once the song is published.</p>}
      <div>
        <SubmitButton className="" pendingLabel="Saving…">Save</SubmitButton>
      </div>
    </form>
  );
}

/** Star toggle for library rows. */
export function FeatureStar({ songId, featured, title }: { songId: string; featured: boolean; title: string }) {
  const [state, action, pending] = useActionState(async () => toggleFeatured(songId, !featured), idle);
  return (
    <form action={action} className="inline">
      <button
        type="submit"
        className="admin-star"
        aria-pressed={featured}
        aria-label={`${featured ? "Unfeature" : "Feature"} ${title}`}
        title={state.status === "error" ? state.message : featured ? "Featured. Click to unfeature." : "Click to feature."}
        disabled={pending}
      >
        {featured ? "★" : "☆"}
      </button>
      {state.status === "error" && <span role="alert" className="sr-only-admin">{state.message}</span>}
    </form>
  );
}
