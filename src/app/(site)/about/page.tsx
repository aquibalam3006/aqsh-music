import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { SignUpLink } from "@/components/pages/SignUpLink";
import "@/components/pages/pages.css";

export const metadata: Metadata = { title: "About · AQSH", description: "The world behind AQSH Music: songs for late nights, long roads and everything words leave out." };

export default function AboutPage() {
  return (
    <main className="site-page">
      <div className="about-intro">
        <div>
          <h1 className="site-page-title">Welcome to my world of sound</h1>
          <p className="site-page-lead">I’m AQSH. This is the place where my music lives: every song, every mood, all in one drifting universe.</p>
        </div>
        <Image src="/brand/aqsh-logo-lime.jpg" alt="AQSH Music logo" width={1400} height={788} sizes="(max-width: 760px) 94vw, 520px" loading="eager" className="about-art" />
      </div>

      <div className="about-body">
        <p>
          Some feelings arrive before the words for them do. That’s where music begins for me: a melody that won’t leave at 2 a.m., a beat that
          matches the rain, one line that says what a whole conversation couldn’t.
        </p>
        <p>
          I don’t want these songs to sit in a list. Here they float, like memories do. Turn the world with your hand, stop at a cover that calls
          you, and stay as long as you like.
        </p>
      </div>

      <p className="about-quote">If a song finds you at the right moment, it was always yours.</p>

      <div className="about-parts">
        <section>
          <h2>Feeling first</h2>
          <p>Calm, restless, in love, a little lost. Songs are gathered by mood, because that’s how we reach for them.</p>
        </section>
        <section>
          <h2>Made for headphones</h2>
          <p>Close your eyes and listen for the small things: a breath, an echo, the quiet just before the drop.</p>
        </section>
        <section>
          <h2>Yours to shape</h2>
          <p>Save what you love and build playlists. As they grow, the home page takes on your covers and your colours.</p>
        </section>
      </div>

      <div className="about-links">
        <Link href="/work">Listen to the music</Link>
        <SignUpLink />
      </div>
    </main>
  );
}
