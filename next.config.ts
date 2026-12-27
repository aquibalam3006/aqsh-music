import type { NextConfig } from "next";

/** Catalogue artwork and profile pictures are public files in Supabase Storage (Phase 5.4). */
const storageHost = (() => {
  try {
    return new URL(process.env.SUPABASE_URL ?? "").hostname;
  } catch {
    return null;
  }
})();

/** Sent with every response (Phase 5.5). The embeds the site shows (Spotify, YouTube) are unaffected. */
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
  // YouTube's player needs the site's origin as referrer, so not "no-referrer".
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  // Only honoured over HTTPS, so localhost is unaffected.
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
];

const nextConfig: NextConfig = {
  /* config options here */
  poweredByHeader: false,
  headers: async () => [
    { source: "/:path*", headers: securityHeaders },
    // Browsers must always ask for the current service worker.
    { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }] },
  ],
  cacheComponents: true,
  partialPrefetching: true,
  images: {
    // Full-size uploads are resized to what is shown, instead of being sent as they are.
    remotePatterns: storageHost ? [{ protocol: "https", hostname: storageHost, pathname: "/storage/v1/object/public/**" }] : [],
  },
  experimental: {
    // Admin artwork uploads (10 MB images + multipart overhead) go through a Server Action,
    // and /admin requests pass through the proxy. Audio never does: it uploads straight to Storage.
    serverActions: { bodySizeLimit: "11mb" },
    proxyClientMaxBodySize: "11mb",
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
