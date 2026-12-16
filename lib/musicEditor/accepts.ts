import { endingOf } from '../designEditor/accepts';

/**
 * The kinds of file the music edit page takes. Plain values, so the page can
 * refuse a file before sending it and the server can check again when it
 * arrives.
 */

/** Songs. Every one of these also plays in a browser, which is how a cut is listened to. */
export const AUDIO_TYPES = ['.wav', '.flac', '.mp3', '.m4a'];
export const COVER_TYPES = ['.png', '.jpg', '.jpeg', '.webp'];

export function kindOf(fileName: string): 'audio' | 'cover' | null {
  const ext = endingOf(fileName);
  if (AUDIO_TYPES.includes(ext)) return 'audio';
  if (COVER_TYPES.includes(ext)) return 'cover';
  return null;
}

const names = (types: string[]) => types.map((ext) => ext.slice(1).toUpperCase()).join(', ');

/** The shortest cut worth publishing, in seconds. */
export const SHORTEST_CUT = 1;

/**
 * A cut does not stop dead. It fades out over this long after its end, in
 * seconds, where the song goes on that far.
 */
export const FADE_OUT = 0.5;

/** "WAV, FLAC, …", for telling someone what to export as. */
export const AUDIO_NAMES = names(AUDIO_TYPES);
export const COVER_NAMES = names(COVER_TYPES);
