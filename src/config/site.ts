/**
 * Site identity and navigation.
 * Placeholder values: replace `name` and `role` with the artist's real details.
 */
export const site = {
  name: "AQSH",
  role: "Music & Sound",
  description:
    "AQSH — releases, music videos and live sessions, gathered as one floating universe.",
  nav: [
    { label: "Home", href: "/" },
    { label: "Work", href: "/work" },
    { label: "About", href: "/about" },
  ],
} as const;

export type NavItem = (typeof site.nav)[number];
