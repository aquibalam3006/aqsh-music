/** A song's title without its version: "Alfaaz (Alan Walker Relight)" and "Alfaaz - Acoustic" are both "alfaaz". */
export function baseTitle(title: string): string {
  const t = title.toLowerCase().trim();
  return t.replace(/\s*[([].*$/, "").replace(/\s+[-–—]\s.*$/, "").trim() || t;
}
