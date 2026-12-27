import type { MetadataRoute } from "next";
import { site } from "@/config/site";

/** Makes the site installable as an app (see /download). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "AQSH Music",
    short_name: "AQSH",
    description: site.description,
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#0a0a0b",
    theme_color: "#0a0a0b",
    categories: ["music", "entertainment"],
    icons: [
      { src: "/brand/app-192.png", sizes: "192x192", type: "image/png" },
      { src: "/brand/app-512.png", sizes: "512x512", type: "image/png" },
      { src: "/brand/app-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Search", url: "/account/discover" },
      { name: "Your profile", url: "/account" },
    ],
  };
}
