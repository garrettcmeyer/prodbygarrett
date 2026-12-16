import { ID_PATTERN, isHexColour } from './designSchema';

/**
 * The shape of lib/musicData.json and the rules it has to follow.
 *
 * The releases used to be written out inside the page's component. They are
 * now a data file that the edit page at /producer/edit writes and that can
 * still be edited by hand, so these checks stand in for the compiler: the site
 * refuses to build on data that would not render, and the edit page refuses
 * to save it.
 *
 * Nothing here touches the file system, so it is safe to import anywhere.
 */

export interface MusicCover {
  /** The copy the page shows, already brought down to a sensible size. */
  src: string;
  /** Its average colour, shown while it loads. */
  tone: string;
  /** The full-size original it was made from, in the release's masters folder. */
  source?: string;
}

export interface MusicTrack {
  id: string;
  title: string;

  // What is published: a short cut of the song.
  /** Site path of the cut. */
  preview: string;
  /** Its length in seconds. */
  duration: number;
  /** Its loudness over time, for drawing it. See encodeWave. */
  wave: string;

  // What it was cut from. Only the edit page reads these.
  /** The whole song's file name, in the release's masters folder. */
  master: string;
  /** The whole song's length in seconds. */
  length: number;
  /** Where in the song the cut starts and ends, in seconds. */
  start: number;
  end: number;
}

export interface MusicRelease {
  id: string;
  title: string;
  artist: string;
  /** What Garrett did on it, in his words. */
  credits: string;
  /** The release date as YYYY-MM-DD. */
  released: string;
  spotify?: string;
  appleMusic?: string;
  /** Shown first on the page. Left out when it is not. */
  featured?: true;
  cover?: MusicCover;
  /** One for a single; several for an EP or an album. */
  tracks: MusicTrack[];
}

export interface MusicData {
  releases: MusicRelease[];
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** A real calendar date written as YYYY-MM-DD. */
export function isDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = DATE_PATTERN.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (year < 1900 || year > 2100) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/**
 * "2025-07-04" as "July 2025". The date is read as written, never turned into
 * a moment in time, so it cannot slip a day in another time zone.
 */
export function formatReleased(released: string): string {
  const match = DATE_PATTERN.exec(released);
  if (!match) return released;
  return `${MONTHS[Number(match[2]) - 1] ?? ''} ${match[1]}`.trim();
}

export function yearOf(released: string): number {
  return Number(released.slice(0, 4));
}

/**
 * The order releases are listed in on the page, on the edit page and in the
 * data file: newest first, and by title when two came out on the same day.
 * Dates written as YYYY-MM-DD sort correctly as text. The language is named so
 * that the server and a visitor's browser always agree on the order.
 */
export function byNewest(a: { released: string; title: string }, b: { released: string; title: string }): number {
  if (a.released !== b.released) return a.released < b.released ? 1 : -1;
  return a.title.localeCompare(b.title, 'en');
}

/** Today as YYYY-MM-DD, by this computer's own calendar. */
export function today(): string {
  const now = new Date();
  const two = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

// ---------------------------------------------------------------------------
// Small rules
// ---------------------------------------------------------------------------

/** What a release with this many tracks is called. One track needs no name. */
export function releaseKind(tracks: number): 'EP' | 'Album' | null {
  if (tracks <= 1) return null;
  return tracks <= 6 ? 'EP' : 'Album';
}

/** A full web address. */
export function isLink(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 600 || !/^https?:\/\//i.test(value)) return false;
  try {
    return Boolean(new URL(value).hostname);
  } catch {
    return false;
  }
}

/** A plain file name: no folders in it, and not a way out of one. */
export function isFileName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 200 &&
    !/[\\/\u0000-\u001f]/.test(value) &&
    value !== '.' &&
    value !== '..'
  );
}

/** Seconds as "1:05". */
export function formatTime(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// The drawn shape of a cut
// ---------------------------------------------------------------------------

/** How many steps a cut's shape is stored in, left to right. */
export const WAVE_STEPS = 200;

/** Levels from 0 to 1 as text, two characters a step. */
export function encodeWave(levels: readonly number[]): string {
  return levels
    .map((level) =>
      Math.max(0, Math.min(255, Math.round(level * 255)))
        .toString(16)
        .padStart(2, '0')
    )
    .join('');
}

/** The levels back out of the text, each from 0 to 1. */
export function decodeWave(wave: string): number[] {
  const levels: number[] = [];
  for (let at = 0; at + 1 < wave.length; at += 2) {
    const value = parseInt(wave.slice(at, at + 2), 16);
    levels.push(Number.isFinite(value) ? value / 255 : 0);
  }
  return levels;
}

function isWave(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 2 && value.length % 2 === 0 && /^[0-9a-f]+$/.test(value);
}

// ---------------------------------------------------------------------------
// The check
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === 'string';
}

function isFilled(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isPath(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('/') && value.length > 1;
}

function isSeconds(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/**
 * Everything wrong with a set of music data, in plain words. An empty list
 * means it can be rendered.
 */
export function checkMusicData(data: unknown): string[] {
  const problems: string[] = [];
  if (!isRecord(data) || !Array.isArray(data.releases)) return ['The data must be an object with a list called "releases".'];

  const releaseIds = new Set<string>();

  data.releases.forEach((release, index) => {
    if (!isRecord(release)) {
      problems.push(`Release ${index + 1} must be an object.`);
      return;
    }
    const name = `Release "${isText(release.id) ? release.id : index + 1}"`;
    const need = (ok: boolean, what: string) => {
      if (!ok) problems.push(`${name}: ${what}`);
    };

    if (isText(release.id) && ID_PATTERN.test(release.id)) {
      need(!releaseIds.has(release.id), 'another release has the same id.');
      releaseIds.add(release.id);
    } else {
      need(false, 'id must be lower-case words joined by hyphens.');
    }
    need(isFilled(release.title), 'title is missing.');
    need(isText(release.artist), 'artist must be text.');
    need(isText(release.credits), 'credits must be text.');
    need(isDate(release.released), 'released must be a date written as YYYY-MM-DD.');
    need(release.spotify === undefined || isLink(release.spotify), 'spotify must be a full link.');
    need(release.appleMusic === undefined || isLink(release.appleMusic), 'appleMusic must be a full link.');
    need(release.featured === undefined || release.featured === true, 'featured must be true, or left out.');

    const cover = release.cover;
    if (cover !== undefined) {
      if (!isRecord(cover)) {
        need(false, 'cover must be an object.');
      } else {
        need(isPath(cover.src), 'cover src must be a path starting with "/".');
        need(isHexColour(cover.tone), 'cover tone must be a hex colour such as #1a1f23.');
        need(cover.source === undefined || isFileName(cover.source), 'cover source must be a file name.');
      }
    }

    if (!Array.isArray(release.tracks) || release.tracks.length === 0) {
      need(false, 'it has no tracks.');
      return;
    }
    const trackIds = new Set<string>();
    release.tracks.forEach((track, trackIndex) => {
      if (!isRecord(track)) {
        need(false, `track ${trackIndex + 1} must be an object.`);
        return;
      }
      const label = `track "${isText(track.id) ? track.id : trackIndex + 1}"`;
      const needTrack = (ok: boolean, what: string) => need(ok, `${label}: ${what}`);

      if (isText(track.id) && ID_PATTERN.test(track.id)) {
        needTrack(!trackIds.has(track.id), 'another track on this release has the same id.');
        trackIds.add(track.id);
      } else {
        needTrack(false, 'id must be lower-case words joined by hyphens.');
      }
      needTrack(isFilled(track.title), 'title is missing.');
      needTrack(isPath(track.preview), 'preview must be a path starting with "/".');
      needTrack(isSeconds(track.duration) && track.duration > 0, 'duration must be above zero.');
      needTrack(isWave(track.wave), 'wave must be the text the edit page writes.');
      needTrack(isFileName(track.master), 'master must be a file name.');
      needTrack(isSeconds(track.length) && track.length > 0, 'length must be above zero.');
      needTrack(
        isSeconds(track.start) && isSeconds(track.end) && track.start < track.end,
        'start must come before end, in seconds.'
      );
    });
  });

  return problems;
}
