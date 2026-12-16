'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { FaSpotify } from 'react-icons/fa';
import { SiApplemusic } from 'react-icons/si';
import type { PublishedRelease } from '@/lib/music';
import { byNewest, formatReleased, releaseKind } from '@/lib/musicSchema';
import styles from './music.module.css';
import { player } from './player';
import TrackPlayer from './TrackPlayer';

const ELSEWHERE = [
  { label: 'Instagram', href: 'https://www.instagram.com/garrettmeyermusic' },
  { label: 'YouTube', href: 'https://www.youtube.com/@prodbygarrettm' },
  { label: 'Email', href: 'mailto:garrettcmeyer@gmail.com' },
];

/** The cover is always two of the row's columns wide. See music.module.css. */
const COVER_SIZES =
  '(min-width: 1760px) 290px, (min-width: 1360px) 17vw, (min-width: 1100px) 20vw, (min-width: 840px) 25vw, 34vw';

const QUIET_LINK =
  'text-neutral-400 transition-colors hover:text-neutral-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-neutral-950';

interface ProductionsProps {
  releases: PublishedRelease[];
  years: { from: number; to: number } | null;
}

/**
 * The music page: every release with its cover, what was done on it, and a
 * preview that plays in place. It is handed its releases by the page, which
 * reads them from lib/musicData.json on the server.
 */
export default function Productions({ releases, years }: ProductionsProps) {
  const sorted = useMemo(() => {
    // The highlighted ones come first; each group runs newest first.
    const list = [...releases].sort(byNewest);
    return [...list.filter((release) => release.featured), ...list.filter((release) => !release.featured)];
  }, [releases]);

  // Nothing keeps playing once the page is left.
  useEffect(() => () => player.stop(), []);

  // The edit page only exists while the site runs on this computer, so the
  // link to it does too. A production build resolves the check of NODE_ENV to
  // false and removes it.
  const [canEdit, setCanEdit] = useState(false);
  useEffect(() => {
    if (process.env.NODE_ENV === 'development') {
      setCanEdit(/^(localhost|127\.0\.0\.1|\[::1\]|.*\.localhost)$/.test(window.location.hostname));
    }
  }, []);

  return (
    <div className="min-h-screen bg-white pb-20 text-neutral-900">
      <header className="mx-auto max-w-[1760px] px-3 pt-10 min-[840px]:px-5 sm:pt-14 lg:pt-20">
        <div className="grid gap-x-8 gap-y-5 lg:grid-cols-12 lg:items-end">
          <h1 className="text-[length:clamp(2.75rem,8vw,8.25rem)] font-medium leading-[0.92] tracking-[-0.05em] text-neutral-950 lg:col-span-9">
            Productions
          </h1>
          <p className="max-w-[36ch] text-[15px] leading-snug text-neutral-500 lg:col-span-3 lg:pb-3 xl:text-base xl:leading-snug">
            <span className="block text-neutral-950">Producer, engineer, songwriter.</span>
            {years && (years.from === years.to ? years.to : `${years.from}–${years.to}`)}
          </p>
        </div>

        <div className="mt-10 flex flex-wrap items-baseline gap-x-6 gap-y-2 border-t border-neutral-200 py-4 text-[15px] lg:mt-16">
          <div className="ml-auto flex flex-wrap gap-x-6 gap-y-2">
            {process.env.NODE_ENV === 'development' && canEdit && (
              <Link href="/producer/edit" className={QUIET_LINK}>
                Edit
              </Link>
            )}
            {ELSEWHERE.map((link) => (
              <a key={link.label} href={link.href} target="_blank" rel="noopener noreferrer" className={QUIET_LINK}>
                {link.label}
              </a>
            ))}
          </div>
        </div>
      </header>

      <main>
        {sorted.length === 0 ? (
          <p className="mx-auto max-w-[1760px] px-3 py-10 text-[15px] text-neutral-500 min-[840px]:px-5">
            Nothing is out yet.
          </p>
        ) : (
          <ul role="list" className={styles.list}>
            {sorted.map((release, index) => {
              const kind = releaseKind(release.tracks.length);
              return (
                <li key={release.id} className={styles.release}>
                  <div
                    className={styles.cover}
                    style={{ '--tone': release.cover?.tone ?? '#f5f5f5' } as CSSProperties}
                  >
                    {release.cover && (
                      <Image
                        src={release.cover.src}
                        alt={`${release.title} cover art`}
                        fill
                        sizes={COVER_SIZES}
                        priority={index < 2}
                        className="object-cover"
                      />
                    )}
                  </div>

                  <div className={styles.text}>
                    <div>
                      <h2 className={styles.title}>{release.title}</h2>
                      {release.artist && <p className={styles.artist}>{release.artist}</p>}
                    </div>
                    <div>
                      {release.credits && <p className={styles.credits}>{release.credits}</p>}
                      <p className={styles.meta}>
                        <span>{kind ? `${kind}, ${formatReleased(release.released)}` : formatReleased(release.released)}</span>
                        {(release.spotify || release.appleMusic) && (
                          <span className={styles.listen}>
                            {release.spotify && (
                              <a
                                href={release.spotify}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`${release.title} on Spotify`}
                                className={styles.spotify}
                              >
                                <FaSpotify aria-hidden="true" focusable="false" />
                              </a>
                            )}
                            {release.appleMusic && (
                              <a
                                href={release.appleMusic}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`${release.title} on Apple Music`}
                                className={styles.appleMusic}
                              >
                                <SiApplemusic aria-hidden="true" focusable="false" />
                              </a>
                            )}
                          </span>
                        )}
                      </p>
                    </div>
                  </div>

                  <div className={styles.players}>
                    {release.tracks.map((track) => (
                      <TrackPlayer
                        key={track.id}
                        track={{
                          key: `${release.id}/${track.id}`,
                          src: track.src,
                          // A single is one song, called what the release is called.
                          title: release.tracks.length > 1 ? track.title : release.title,
                          artist: release.artist,
                          artwork: release.cover?.src,
                        }}
                        wave={track.wave}
                        duration={track.duration}
                        heading={release.tracks.length > 1 ? track.title : undefined}
                      />
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </main>
    </div>
  );
}
