import type { MusicData } from '../musicSchema';

/**
 * What the music edit page and the routes behind it say to each other. Types
 * only: nothing here runs, so both sides can import it.
 */

/** What comes with an uploaded file: its name, and what it is for. */
export type UploadDetails =
  /**
   * A song that starts a new release. `several` says more songs follow for
   * the same release, so this track is named after its own file and not after
   * the release.
   */
  | { name: string; as: 'release'; title?: string; several?: boolean }
  /** Another track on a release that is already there. */
  | { name: string; as: 'track'; release: string; title?: string }
  /** A new file for a track, in place of the one it was cut from. */
  | { name: string; as: 'audio'; release: string; track: string }
  /** A release's cover. */
  | { name: string; as: 'cover'; release: string };

export interface UploadResult {
  data: MusicData;
  /** Goes up with every saved change. See store.ts. */
  revision: number;
  releaseId: string;
  trackId?: string;
  /** Anything done to the file that the person should know about. */
  notes: string[];
}

/** `null` clears a link. */
export interface ReleasePatch {
  title?: string;
  artist?: string;
  credits?: string;
  released?: string;
  spotify?: string | null;
  appleMusic?: string | null;
  /** Whether it is shown first on the page. */
  featured?: boolean;
}

export interface TrackPatch {
  title?: string;
}

export type MusicOp =
  | { op: 'updateRelease'; id: string; patch: ReleasePatch }
  | { op: 'updateTrack'; release: string; track: string; patch: TrackPatch }
  /** Publish a different part of the song. Seconds into the whole song. */
  | { op: 'cut'; release: string; track: string; start: number; end: number }
  | { op: 'orderTracks'; release: string; tracks: string[] }
  | { op: 'removeTrack'; release: string; track: string }
  | { op: 'removeRelease'; id: string }
  /** Put back what a removal took off. `from` is the folder it went to. */
  | { op: 'restore'; from: string };

export interface OpResult {
  data: MusicData;
  /** Goes up with every saved change. See store.ts. */
  revision: number;
  /** After a removal: the folder inside removed-music that holds what was taken off. */
  removedTo?: string;
}

/**
 * How loud a whole song is over time, for drawing it. Each list has one value
 * from 0 to 255 for every slice of the song, `rate` slices to the second.
 */
export interface Levels {
  rate: number;
  /** The loudest moment in each slice. */
  peak: number[];
  /** The average level of each slice, which is closer to how loud it sounds. */
  rms: number[];
}

/** What the page is told about a whole song before it draws it. */
export interface MasterInfo {
  length: number;
  levels: Levels;
}
