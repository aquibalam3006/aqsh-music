"use server";

import { revalidatePath } from "next/cache";
import { isUuid } from "@/lib/profile-validation";
import { getAccount, type AccountSession } from "@/server/accounts";

/*
 * Who can see a listener, and whom they follow. Both work as the listener, so Row Level Security
 * limits them to their own rows, and only public profiles can be followed.
 */

export type SwitchResult = { status: "ok" } | { status: "error"; message: string };
const TRY_AGAIN = "Something went wrong on our side. Try again in a moment.";

async function run(what: string, work: (s: AccountSession) => PromiseLike<{ error: { code?: string; hint?: string; message: string } | null }>): Promise<SwitchResult> {
  try {
    const s = await getAccount();
    if (!s) return { status: "error", message: "Your session has ended. Sign in again." };
    const { error } = await work(s);
    if (error) {
      if (error.hint === "limit:follows") return { status: "error", message: "You follow the most people an account can (2,000)." };
      if (error.code === "42501") return { status: "error", message: "This profile isn't public any more." };
      console.error(`[people] ${what}:`, error.code, error.message);
      return { status: "error", message: TRY_AGAIN };
    }
  } catch (error) {
    console.error(`[people] ${what}:`, error);
    return { status: "error", message: TRY_AGAIN };
  }
  revalidatePath("/account", "layout");
  return { status: "ok" };
}

export async function setProfilePublic(on: boolean): Promise<SwitchResult> {
  return run("profile visibility", async (s) => {
    if (on && !s.account.username) return { error: { message: "no username", code: "no-username" } };
    return s.db.from("profiles").update({ is_public: on === true }).eq("id", s.account.id);
  });
}

export async function setPlaylistPublic(id: string, on: boolean): Promise<SwitchResult> {
  if (!isUuid(id)) return { status: "error", message: "That playlist doesn't exist." };
  return run("playlist visibility", (s) => s.db.from("playlists").update({ is_public: on === true }).eq("id", id));
}

export async function setFollow(userId: string, on: boolean): Promise<SwitchResult> {
  if (!isUuid(userId)) return { status: "error", message: "That profile doesn't exist." };
  return run("follow", async (s) => {
    if (!on) return s.db.from("follows").delete().eq("follower_id", s.account.id).eq("followed_id", userId);
    const added = await s.db.from("follows").insert({ followed_id: userId });
    return added.error?.code === "23505" ? { error: null } : added; // already following
  });
}
