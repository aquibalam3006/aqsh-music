import { notFound } from "next/navigation";

/**
 * Any public URL without a page of its own (for now: /work and /about) lands
 * here and shows (site)/not-found.tsx *inside* the site layout. Without this,
 * Next's root 404 would replace the layout and stop the music player.
 */
export default function Missing() {
  notFound();
}
