/** A song's title without its version: "Alfaaz (Alan Walker Relight)" and "Alfaaz - Acoustic" are both "alfaaz". */
export function baseTitle(title: string): string {
  const t = title.toLowerCase().trim();
  return t.replace(/\s*[([].*$/, "").replace(/\s+[-–—]\s.*$/, "").trim() || t;
}

/** Lower case, letters and digits only, single spaces: for comparing titles and names. */
export function normalTitle(s: string): string {
  return s.normalize("NFKC").toLowerCase().replace(/['’]/g, "").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
}

const NOISE = /\b(official|lyrical|lyrics?|music|video|audio|visuali[sz]er|full|songs?|hd|hq|4k|8k|new|latest|with|feat|ft|and|x)\b/g;

/**
 * The parts of a video's title that say something, normalised: "Alan Walker - Faded (Official Video)"
 * is ["alan walker", "faded"]. Parts made up only of the given names are left out: ["faded"].
 */
export function videoSegments(title: string, names: readonly string[] = []): string[] {
  const without = names.map(normalTitle).filter(Boolean);
  return title
    .replace(/\([^)]*\)|\[[^\]]*\]|#\S+/g, " ")
    .split(/[|:•~]|\s[-–—]+\s/)
    .map((part) => {
      const text = normalTitle(part).replace(NOISE, " ").replace(/\s+/g, " ").trim();
      let rest = ` ${text} `;
      for (const name of without) rest = rest.replaceAll(` ${name} `, " ");
      return rest.trim() ? text : "";
    })
    .filter(Boolean);
}
