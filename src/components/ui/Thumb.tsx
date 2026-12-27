import Image from "next/image";

/** Public files in this project's Supabase Storage (catalogue artwork, profile pictures). */
export const isStorageImage = (url: string) => /^https:\/\/[^/]+\/storage\/v1\/object\/public\//.test(url);

type Props = {
  url: string;
  /** Displayed size in CSS pixels (square). */
  size: number;
  /** For images from other services (Spotify, YouTube): sent without a referrer, as before. */
  referrerPolicy?: "no-referrer";
  eager?: boolean;
};

/**
 * A small square picture (Phase 5.4). Catalogue artwork and profile pictures are uploaded at full
 * size (up to 10 MB), so they go through Next's image optimizer and arrive at the size shown (1× and
 * 2×) instead of the original. Spotify and YouTube artwork stays as their servers send it.
 */
export function Thumb({ url, size, referrerPolicy, eager }: Props) {
  if (isStorageImage(url)) {
    return <Image src={url} alt="" width={size} height={size} sizes={`${size}px`} loading={eager ? "eager" : "lazy"} />;
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- artwork from Spotify / YouTube, already small
    <img src={url} alt="" width={size} height={size} loading={eager ? "eager" : "lazy"} decoding="async" referrerPolicy={referrerPolicy} />
  );
}
