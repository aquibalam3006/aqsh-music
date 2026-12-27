import type { Metadata, Viewport } from "next";
import { Montserrat, Playfair_Display } from "next/font/google";
import { PwaSetup } from "@/components/pwa/install";
import { site } from "@/config/site";
import "./globals.css";

// Matched to the logo: Montserrat for its "MUSIC", a high-contrast serif for its letters.
const ui = Montserrat({ variable: "--font-ui", subsets: ["latin"] });
const display = Playfair_Display({ variable: "--font-display", subsets: ["latin"] });

export const metadata: Metadata = {
  // Absolute links to the preview image; set SITE_URL on the live server.
  metadataBase: new URL(process.env.SITE_URL?.trim() || "http://localhost:3000"),
  title: `${site.name} — ${site.role}`,
  description: site.description,
  // Installed on an iPhone or iPad: its own window, with the site's black behind the status bar.
  appleWebApp: { capable: true, title: site.name, statusBarStyle: "black" },
};

export const viewport: Viewport = {
  themeColor: "#0a0a0b",
  colorScheme: "dark",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${ui.variable} ${display.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        {children}
        <PwaSetup />
      </body>
    </html>
  );
}
