import { Hero } from "@/components/hero/Hero";
import { artworks } from "@/data/artworks";

export default function Home() {
  return (
    <main>
      <Hero artworks={artworks} />
    </main>
  );
}
