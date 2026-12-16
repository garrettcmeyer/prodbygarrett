import { block, isDict, ordered } from '../designEditor/serialise';

/**
 * How lib/musicData.json is written. Like the designs file, it is meant to
 * stay readable and to diff well: a track or a cover goes on a single line,
 * and keys are put in a fixed order so the file looks the same whichever way a
 * value got there.
 */

const RELEASE_KEYS = ['id', 'title', 'artist', 'credits', 'released', 'spotify', 'appleMusic', 'featured', 'cover', 'tracks'];
const COVER_KEYS = ['src', 'tone', 'source'];
const TRACK_KEYS = ['id', 'title', 'preview', 'duration', 'wave', 'master', 'length', 'start', 'end'];

/** The text of lib/musicData.json for this data. */
export function formatMusicData(data: { releases: unknown[] }): string {
  const tidy = {
    releases: data.releases.map((release) => {
      if (!isDict(release)) return release;
      const next = ordered(release, RELEASE_KEYS);
      if (isDict(next.cover)) next.cover = ordered(next.cover, COVER_KEYS);
      if (Array.isArray(next.tracks)) {
        next.tracks = next.tracks.map((track) => (isDict(track) ? ordered(track, TRACK_KEYS) : track));
      }
      return next;
    }),
  };
  return `${block(tidy, '')}\n`;
}
