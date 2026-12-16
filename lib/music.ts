import raw from './musicData.json';
import { checkMusicData, yearOf, type MusicData } from './musicSchema';

/**
 * The releases shown on /producer and /music.
 *
 * The content is in musicData.json. The edit page at /producer/edit writes
 * that file when the site runs on this computer; it can also be edited by
 * hand. The data is checked here as it is read, so a mistake stops the site
 * from building with a message that names it, instead of rendering wrong.
 *
 * This file is read by the server only. The page is handed the published half
 * of each release (below), so nothing about where the full songs are kept
 * reaches a visitor.
 */

const data = raw as unknown as MusicData;

const problems = checkMusicData(data);
if (problems.length > 0) {
  throw new Error(`lib/musicData.json cannot be shown:\n- ${problems.join('\n- ')}`);
}

export interface PublishedTrack {
  id: string;
  title: string;
  /** Site path of the cut that plays. */
  src: string;
  /** Seconds. */
  duration: number;
  /** See decodeWave in musicSchema.ts. */
  wave: string;
}

export interface PublishedRelease {
  id: string;
  title: string;
  artist: string;
  credits: string;
  /** YYYY-MM-DD. */
  released: string;
  spotify?: string;
  appleMusic?: string;
  /** Shown first. */
  featured?: true;
  cover?: { src: string; tone: string };
  tracks: PublishedTrack[];
}

export const releases: PublishedRelease[] = data.releases.map((release) => ({
  id: release.id,
  title: release.title,
  artist: release.artist,
  credits: release.credits,
  released: release.released,
  ...(release.spotify ? { spotify: release.spotify } : {}),
  ...(release.appleMusic ? { appleMusic: release.appleMusic } : {}),
  ...(release.featured ? { featured: true as const } : {}),
  ...(release.cover ? { cover: { src: release.cover.src, tone: release.cover.tone } } : {}),
  tracks: release.tracks.map((track) => ({
    id: track.id,
    title: track.title,
    src: track.preview,
    duration: track.duration,
    wave: track.wave,
  })),
}));

/** The first and last year anything here came out, or null when there is nothing yet. */
export const musicYears: { from: number; to: number } | null =
  releases.length === 0
    ? null
    : {
        from: Math.min(...releases.map((release) => yearOf(release.released))),
        to: Math.max(...releases.map((release) => yearOf(release.released))),
      };
