import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { Avatar } from "@/components/ui/Avatar";
import { isStorageImage } from "@/components/ui/Thumb";
import type { Person, PlaylistCard } from "@/server/people";
import "./profile.css";

/* The profile page's building blocks: the listener's own page and other listeners' public ones. */

export function ProfileHero({ name, avatarUrl, label, meta, children }: { name: string; avatarUrl: string | null; label: string; meta: ReactNode; children?: ReactNode }) {
  return (
    <header className="profile-hero">
      <Avatar url={avatarUrl} name={name} size={200} />
      <div className="profile-hero-text">
        <p>{label}</p>
        <h1 data-profile-name="">{name}</h1>
        <p className="profile-meta">{meta}</p>
        {children && <div className="profile-actions">{children}</div>}
      </div>
    </header>
  );
}

export function ProfileSection({ id, title, note, more, children }: { id: string; title: string; note?: string; more?: string; children: ReactNode }) {
  return (
    <section className="profile-section" aria-labelledby={`${id}-h`} data-section={id}>
      <div className="profile-section-head">
        <div>
          <h2 id={`${id}-h`}>{title}</h2>
          {note && <p>{note}</p>}
        </div>
        {more && (
          <Link href={more} className="profile-more">
            Show all<span className="sr-only">: {title}</span>
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

type Tile = { key: string; href: string; name: string; kind: string; artworkUrl: string | null; round?: boolean };

function Tiles({ tiles }: { tiles: Tile[] }) {
  return (
    <ul className="profile-tiles">
      {tiles.map((t) => (
        <li key={t.key}>
          <Link href={t.href} prefetch={false} className="profile-tile" data-round={t.round ? "" : undefined}>
            <span className="profile-tile-art">
              {t.artworkUrl ? (
                isStorageImage(t.artworkUrl) ? (
                  <Image src={t.artworkUrl} alt="" fill sizes="190px" />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element -- artwork from Spotify / YouTube, already small
                  <img src={t.artworkUrl} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                )
              ) : (
                <span aria-hidden="true">{t.name.trim()[0]?.toUpperCase() ?? "♪"}</span>
              )}
            </span>
            <span className="profile-tile-name">{t.name}</span>
            <span className="profile-tile-kind">{t.kind}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export const PeopleTiles = ({ people }: { people: Person[] }) => (
  <Tiles tiles={people.map((p) => ({ key: p.username, href: `/account/people/${p.username}`, name: p.name, kind: "Profile", artworkUrl: p.avatarUrl, round: true }))} />
);

export const ArtistTiles = ({ artists }: { artists: { name: string; artworkUrl: string | null }[] }) => (
  <Tiles tiles={artists.map((a) => ({ key: a.name, href: `/account/discover?q=${encodeURIComponent(a.name)}`, name: a.name, kind: "Artist", artworkUrl: a.artworkUrl, round: true }))} />
);

export const PlaylistTiles = ({ playlists, base }: { playlists: PlaylistCard[]; base: string }) => (
  <Tiles tiles={playlists.map((p) => ({ key: p.id, href: `${base}/${p.id}`, name: p.name, kind: `${p.count} ${p.count === 1 ? "song" : "songs"}`, artworkUrl: p.artworkUrl }))} />
);
