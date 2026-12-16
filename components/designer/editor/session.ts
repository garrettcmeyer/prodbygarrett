import type { ArchiveEntry } from '@/lib/designArchive';
import type { DesignData } from '@/lib/designSchema';
import type { EditOp, OpResult, PiecePatch, ProjectPatch } from '@/lib/designEditor/types';
import { loadData, sendChange, Unreachable } from './client';
import { messageOf, withPiecePatch, withProjectPatch } from './model';

/**
 * The edit page's copy of the data and the changes on their way to the file.
 *
 * What the page shows is always the file as last heard from, with every change
 * that has not been confirmed yet laid over it. So a change appears at once,
 * and if it cannot be saved it disappears again and the reason is shown,
 * rather than the page and the file quietly disagreeing.
 *
 * Changes are sent one at a time, in the order they were made. Typing is held
 * for a moment so a title is saved once, not once per letter.
 */

/** How long typing has to pause before it is saved. */
const TYPING_PAUSE = 600;
/** How long to wait before asking again when the site does not answer. */
const RETRY_PAUSE = 2000;

interface Waiting {
  op: EditOp;
  /** Not sent before this moment. */
  notBefore: number;
  done?: { resolve: (result: OpResult) => void; reject: (error: Error) => void };
}

export interface View {
  data: DesignData;
  /** Changes made here that the file does not have yet. */
  unsaved: number;
  /** Why the last change was not saved, until something else is. */
  error: string | null;
  /** The site on this computer has stopped answering and is being asked again. */
  unreachable: boolean;
  /** Something has been saved since the page was opened. */
  savedOnce: boolean;
}

/** What a change does to the data, mirroring lib/designEditor/ops.ts. */
function applyLocally(data: DesignData, op: EditOp): DesignData {
  switch (op.op) {
    case 'arrange': {
      const listed = new Set(op.archive.map((entry) => entry.id));
      return { ...data, archive: [...op.archive, ...data.archive.filter((entry) => !listed.has(entry.id))] };
    }
    case 'updatePiece':
      return withPiecePatch(data, op.id, op.patch);
    case 'updateProject':
      return withProjectPatch(data, op.id, op.patch);
    case 'removePiece':
      return {
        ...data,
        projects: data.projects
          .map((project) =>
            project.pieces.some((piece) => piece.id === op.id)
              ? { ...project, pieces: project.pieces.filter((piece) => piece.id !== op.id) }
              : project
          )
          .filter((project) => project.pieces.length > 0),
      };
    case 'removeProject':
      return { ...data, projects: data.projects.filter((project) => project.id !== op.id) };
  }
}

export class Session {
  private file: DesignData;
  private revision: number;
  private waiting: Waiting[] = [];
  private flying: Waiting | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<() => void>();
  private error: string | null = null;
  private unreachable = false;
  private savedOnce = false;
  private view: View;

  constructor(data: DesignData, revision: number) {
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
  adopt(data: DesignData, revision: number): void {
    if (revision <= this.revision) return;
    this.file = data;
    this.revision = revision;
    this.publish();
  }

  /** A new order or new tile sizes. Only the latest one waiting is sent. */
  arrange(archive: ArchiveEntry[]): void {
    const queued = this.waiting.find((item) => item.op.op === 'arrange');
    if (queued) queued.op = { op: 'arrange', archive };
    else this.waiting.push({ op: { op: 'arrange', archive }, notBefore: 0 });
    this.changed();
  }

  /** Change what is said about a piece. `now` skips the pause for typing. */
  patchPiece(id: string, patch: PiecePatch, now = false): void {
    const queued = this.waiting.find((item) => item.op.op === 'updatePiece' && item.op.id === id);
    if (queued && queued.op.op === 'updatePiece') {
      queued.op = { ...queued.op, patch: { ...queued.op.patch, ...patch } };
      queued.notBefore = now ? 0 : Date.now() + TYPING_PAUSE;
    } else {
      this.waiting.push({ op: { op: 'updatePiece', id, patch }, notBefore: now ? 0 : Date.now() + TYPING_PAUSE });
    }
    this.changed();
  }

  patchProject(id: string, patch: ProjectPatch, now = false): void {
    const queued = this.waiting.find((item) => item.op.op === 'updateProject' && item.op.id === id);
    if (queued && queued.op.op === 'updateProject') {
      queued.op = { ...queued.op, patch: { ...queued.op.patch, ...patch } };
      queued.notBefore = now ? 0 : Date.now() + TYPING_PAUSE;
    } else {
      this.waiting.push({ op: { op: 'updateProject', id, patch }, notBefore: now ? 0 : Date.now() + TYPING_PAUSE });
    }
    this.changed();
  }

  /**
   * Take a piece or a project off the site. Anything typed before it is saved
   * first. Settles once the file and the folders have changed, or with the
   * reason they did not.
   */
  remove(op: Extract<EditOp, { op: 'removePiece' | 'removeProject' }>): Promise<OpResult> {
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
    const newer = this.waiting.find(
      (other) =>
        other.op.op === item.op.op &&
        (other.op.op === 'arrange' || (other.op as { id?: string }).id === (item.op as { id?: string }).id)
    );
    if (!newer) {
      this.waiting.unshift(item);
    } else if (
      (newer.op.op === 'updatePiece' && item.op.op === 'updatePiece') ||
      (newer.op.op === 'updateProject' && item.op.op === 'updateProject')
    ) {
      newer.op = { ...newer.op, patch: { ...item.op.patch, ...newer.op.patch } } as EditOp;
    }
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
