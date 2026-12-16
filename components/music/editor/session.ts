import { messageOf } from '@/components/designer/editor/model';
import type { MusicData, MusicRelease, MusicTrack } from '@/lib/musicSchema';
import type { MusicOp, OpResult } from '@/lib/musicEditor/types';
import { loadData, sendChange, Unreachable } from './client';

/**
 * The music edit page's copy of the data and the changes on their way to the
 * file. It works the way the designs edit page's does (see
 * components/designer/editor/session.ts):
 *
 * What the page shows is always the file as last heard from, with every change
 * that has not been confirmed yet laid over it. So a change appears at once,
 * and if it cannot be saved it disappears again and the reason is shown.
 *
 * Changes are sent one at a time, in the order they were made. Typing is held
 * for a moment so a title is saved once, not once per letter.
 */

/** How long typing has to pause before it is saved. */
const TYPING_PAUSE = 600;
/** How long to wait before asking again when the site does not answer. */
const RETRY_PAUSE = 2000;

/** The changes that take something off the page or put it back. Each one is answered. */
export type Act = Extract<MusicOp, { op: 'removeTrack' | 'removeRelease' | 'restore' }>;
/** The changes that can simply be made again with other values. */
export type Edit = Exclude<MusicOp, Act>;

interface Waiting {
  op: MusicOp;
  /** Not sent before this moment. */
  notBefore: number;
  done?: { resolve: (result: OpResult) => void; reject: (error: Error) => void };
}

export interface View {
  data: MusicData;
  /** Changes made here that the file does not have yet. */
  unsaved: number;
  /** Why the last change was not saved, until something else is. */
  error: string | null;
  /** The site on this computer has stopped answering and is being asked again. */
  unreachable: boolean;
  /** Something has been saved since the page was opened. */
  savedOnce: boolean;
}

/** What a change is a change to. Two changes to the same thing fold into one. */
export function targetOf(op: MusicOp): string | null {
  switch (op.op) {
    case 'updateRelease':
      return `release ${op.id}`;
    case 'updateTrack':
      return `track ${op.release} ${op.track}`;
    case 'cut':
      return `cut ${op.release} ${op.track}`;
    case 'orderTracks':
      return `order ${op.release}`;
    default:
      return null;
  }
}

/** The later of two changes to the same thing, carrying what the earlier one changed as well. */
function fold(earlier: MusicOp, later: MusicOp): MusicOp {
  if (earlier.op === 'updateRelease' && later.op === 'updateRelease') {
    return { ...later, patch: { ...earlier.patch, ...later.patch } };
  }
  if (earlier.op === 'updateTrack' && later.op === 'updateTrack') {
    return { ...later, patch: { ...earlier.patch, ...later.patch } };
  }
  return later;
}

function withRelease(data: MusicData, id: string, change: (release: MusicRelease) => MusicRelease): MusicData {
  return { ...data, releases: data.releases.map((release) => (release.id === id ? change(release) : release)) };
}

function withTrack(
  data: MusicData,
  releaseId: string,
  trackId: string,
  change: (track: MusicTrack) => MusicTrack
): MusicData {
  return withRelease(data, releaseId, (release) => ({
    ...release,
    tracks: release.tracks.map((track) => (track.id === trackId ? change(track) : track)),
  }));
}

/** What a change does to the data, mirroring lib/musicEditor/ops.ts. */
function applyLocally(data: MusicData, op: MusicOp): MusicData {
  switch (op.op) {
    case 'updateRelease':
      return withRelease(data, op.id, (release) => {
        const next: MusicRelease = { ...release };
        const { title, artist, credits, released } = op.patch;
        if (title !== undefined) next.title = title;
        if (artist !== undefined) next.artist = artist;
        if (credits !== undefined) next.credits = credits;
        if (released !== undefined) next.released = released;
        for (const key of ['spotify', 'appleMusic'] as const) {
          const link = op.patch[key];
          if (link === undefined) continue;
          if (link) next[key] = link;
          else delete next[key];
        }
        if (op.patch.featured === true) next.featured = true;
        else if (op.patch.featured === false) delete next.featured;
        return next;
      });
    case 'updateTrack':
      return withTrack(data, op.release, op.track, (track) =>
        op.patch.title === undefined ? track : { ...track, title: op.patch.title }
      );
    case 'cut':
      return withTrack(data, op.release, op.track, (track) => ({ ...track, start: op.start, end: op.end }));
    case 'orderTracks':
      return withRelease(data, op.release, (release) => {
        const listed = op.tracks.flatMap((id) => release.tracks.filter((track) => track.id === id));
        return { ...release, tracks: [...listed, ...release.tracks.filter((track) => !op.tracks.includes(track.id))] };
      });
    case 'removeTrack':
      return withRelease(data, op.release, (release) => ({
        ...release,
        tracks: release.tracks.filter((track) => track.id !== op.track),
      }));
    case 'removeRelease':
      return { ...data, releases: data.releases.filter((release) => release.id !== op.id) };
    case 'restore':
      // What comes back is only known once the file has been read again.
      return data;
  }
}

export class Session {
  private file: MusicData;
  private revision: number;
  private waiting: Waiting[] = [];
  private flying: Waiting | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<() => void>();
  private error: string | null = null;
  private unreachable = false;
  private savedOnce = false;
  private view: View;

  constructor(data: MusicData, revision: number) {
    this.file = data;
    this.revision = revision;
    this.view = this.compose();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getView = (): View => this.view;

  /**
   * Take the file's contents from an answer. Answers can arrive out of order
   * (an upload and a rename travel separately), so an older one is ignored.
   */
  adopt(data: MusicData, revision: number): void {
    if (revision <= this.revision) return;
    this.file = data;
    this.revision = revision;
    this.savedOnce = true;
    this.publish();
  }

  /**
   * Make a change. One that is still waiting for the same thing absorbs it,
   * so only the latest is sent. `hold` waits for a pause, for typing.
   */
  send(op: Edit, hold = false): void {
    const target = targetOf(op);
    const queued = this.waiting.find((item) => targetOf(item.op) === target);
    const notBefore = hold ? Date.now() + TYPING_PAUSE : 0;
    if (queued) {
      queued.op = fold(queued.op, op);
      queued.notBefore = notBefore;
    } else {
      this.waiting.push({ op, notBefore });
    }
    this.changed();
  }

  /**
   * Take a release or a track off the site, or put one back. Anything typed
   * before it is saved first. Settles once the file and the folders have
   * changed, or with the reason they did not.
   */
  act(op: Act): Promise<OpResult> {
    this.waiting.forEach((item) => {
      item.notBefore = 0;
    });
    const result = new Promise<OpResult>((resolve, reject) => {
      this.waiting.push({ op, notBefore: 0, done: { resolve, reject } });
    });
    this.changed();
    return result;
  }

  /** Save whatever is still being held for a pause in typing. */
  flush(): void {
    if (!this.waiting.some((item) => item.notBefore > 0)) return;
    this.waiting.forEach((item) => {
      item.notBefore = 0;
    });
    this.pump();
  }

  clearError(): void {
    if (!this.error) return;
    this.error = null;
    this.publish();
  }

  /**
   * Read the file again, for a change made outside this page. Skipped while
   * anything here is unsaved, so it can never undo what is being typed.
   */
  async refresh(): Promise<void> {
    if (this.flying || this.waiting.length > 0) return;
    try {
      const loaded = await loadData();
      if (this.flying || this.waiting.length > 0 || loaded.revision < this.revision) return;
      this.file = loaded.data;
      this.revision = loaded.revision;
      this.publish();
    } catch {
      // The next change will say so if the site has gone away.
    }
  }

  /**
   * Put back a change that got no answer. If the same thing was changed again
   * in the meantime, the newer change absorbs it, so the two can never be
   * saved in the wrong order.
   */
  private keep(item: Waiting): void {
    const target = targetOf(item.op);
    const newer = target === null ? undefined : this.waiting.find((other) => targetOf(other.op) === target);
    if (newer) newer.op = fold(item.op, newer.op);
    else this.waiting.unshift(item);
    const until = Date.now() + RETRY_PAUSE;
    this.waiting.forEach((other) => {
      other.notBefore = Math.max(other.notBefore, until);
    });
  }

  private compose(): View {
    let data = this.file;
    const pending = this.flying ? [this.flying, ...this.waiting] : this.waiting;
    for (const item of pending) data = applyLocally(data, item.op);
    return {
      data,
      unsaved: pending.length,
      error: this.error,
      unreachable: this.unreachable,
      savedOnce: this.savedOnce,
    };
  }

  private publish(): void {
    this.view = this.compose();
    this.listeners.forEach((listener) => listener());
  }

  private changed(): void {
    this.publish();
    this.pump();
  }

  private pump(): void {
    if (this.flying) return;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.waiting.length === 0) return;

    // Changes to different things do not depend on each other, so one that is
    // being held for typing does not hold up the rest.
    const now = Date.now();
    const index = this.waiting.findIndex((item) => item.notBefore <= now);
    if (index === -1) {
      const soonest = Math.min(...this.waiting.map((item) => item.notBefore));
      this.timer = setTimeout(() => {
        this.timer = null;
        this.pump();
      }, Math.max(20, soonest - now));
      return;
    }

    const [next] = this.waiting.splice(index, 1);
    this.flying = next;

    sendChange(next.op)
      .then(
        (result) => {
          this.flying = null;
          this.error = null;
          this.unreachable = false;
          this.savedOnce = true;
          if (result.revision > this.revision) {
            this.file = result.data;
            this.revision = result.revision;
          }
          next.done?.resolve(result);
        },
        (error: unknown) => {
          this.flying = null;
          if (error instanceof Unreachable && !next.done) {
            // Nothing is wrong with the change itself. Keep it and ask again.
            this.keep(next);
            this.unreachable = true;
            return;
          }
          this.error = messageOf(error);
          next.done?.reject(error instanceof Error ? error : new Error(this.error));
        }
      )
      .finally(() => {
        this.publish();
        this.pump();
      });
  }
}
