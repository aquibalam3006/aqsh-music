import type { Metadata } from "next";
import { Suspense } from "react";
import { AccountShell, FormSkeleton } from "@/components/account/AccountShell";
import { FavouritesForm } from "@/components/account/ProfileForms";
import { requireAccount } from "@/server/accounts";
import { getFavourites, listFavouriteChoices, type Choice } from "@/server/library";

export const metadata: Metadata = { title: "Favourites", robots: { index: false } };

/** Choices plus anything already chosen that's no longer offered (so it can still be unticked). */
function withChosen(choices: Choice[], chosen: string[], names: Record<string, string>, kind: string): Choice[] {
  const missing = chosen.filter((id) => !choices.some((c) => c.id === id)).map((id) => ({ id, name: names[`${kind}:${id}`] ?? "Unknown" }));
  return [...choices, ...missing];
}

async function Preferences() {
  const { db } = await requireAccount("/account/preferences");
  const [choices, favourites] = await Promise.all([listFavouriteChoices(), getFavourites(db)]);
  return (
    <>
      <section className="account-section" aria-labelledby="favourites-h">
        <h2 id="favourites-h" className="account-section-title">
          Favourites
        </h2>
        <p className="account-intro">The artists, genres and moods you like most.</p>
        <FavouritesForm
          choices={{
            artists: withChosen(choices.artists, favourites.artists, favourites.names, "artist"),
            genres: withChosen(choices.genres, favourites.genres, favourites.names, "genre"),
            moods: withChosen(choices.moods, favourites.moods, favourites.names, "mood"),
          }}
          selected={favourites}
        />
      </section>
    </>
  );
}

export default function PreferencesPage() {
  return (
    <AccountShell title="Favourites" wide>
      <Suspense fallback={<FormSkeleton fields={4} />}>
        <Preferences />
      </Suspense>
    </AccountShell>
  );
}
