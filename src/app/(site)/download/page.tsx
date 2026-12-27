import type { Metadata } from "next";
import Image from "next/image";
import { InstallCard } from "@/components/pwa/install";
import "@/components/pages/pages.css";

export const metadata: Metadata = { title: "Download · AQSH", description: "Install AQSH Music on your phone or computer." };

export default function DownloadPage() {
  return (
    <main className="site-page">
      <div className="download">
        <Image src="/brand/app-512.png" alt="" width={168} height={168} className="download-icon" />
        <div>
          <h1 className="site-page-title">Get the app</h1>
          <p className="site-page-lead">AQSH on your home screen: your songs, playlists and search, one tap away.</p>
          <InstallCard />
        </div>
      </div>
    </main>
  );
}
