import { promises as fs } from 'fs';
import path from 'path';
import { EditError } from '../designEditor/store';
import { byNewest, checkMusicData, type MusicData } from '../musicSchema';
import { formatMusicData } from './serialise';

/**
 * Reading and writing lib/musicData.json for the music edit page, and where
 * its files go.
 *
 * Server only, and only ever loaded while the site runs on this computer: the
 * routes that use it are compiled out of a production build.
 */

const ROOT = process.cwd();

export const DATA_FILE = path.join(ROOT, 'lib', 'musicData.json');
const PUBLIC_DIR = path.join(ROOT, 'public');
/** The only folder the edit page ever writes published files into: the cuts and the covers. */
export const MUSIC_DIR = path.join(PUBLIC_DIR, 'music');
/**
 * Whole songs and full-size covers, one folder a release. It is outside
 * public/, so nothing in it is served: only the cut made from a song is.
 */
export const MASTERS_DIR = path.join(ROOT, 'music-masters');
/**
 * Where a removed release's files go. It is outside public/ too, and it
 * ignores itself in git, so nothing in it is ever published.
 */
export const REMOVED_DIR = path.join(ROOT, 'removed-music');

// Each route is compiled into its own bundle with its own copy of this module,
// so the queue has to live somewhere they all share.
const shared = globalThis as typeof globalThis & {
  __musicEditorQueue?: Promise<unknown>;
  __musicEditorRevision?: number;
};

/**
 * A number that goes up with every saved change. Two answers can reach the
 * page out of order; the page keeps whichever carries the higher number. It
 * starts from the clock so that it also rises across a restart.
 */
export function currentRevision(): number {
  return (shared.__musicEditorRevision ??= Date.now());
}

function nextRevision(): number {
  const next = Math.max(Date.now(), currentRevision() + 1);
  shared.__musicEditorRevision = next;
  return next;
}

/** Run one change at a time, so two saves can never overwrite each other. */
function exclusive<T>(task: () => Promise<T>): Promise<T> {
  const run = (shared.__musicEditorQueue ?? Promise.resolve()).then(task, task);
  shared.__musicEditorQueue = run.catch(() => undefined);
  return run;
}

export async function readMusicData(): Promise<MusicData> {
  let text: string;
  try {
    text = await fs.readFile(DATA_FILE, 'utf8');
  } catch {
    throw new EditError('lib/musicData.json is missing.', 500);
  }

  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new EditError(
      `lib/musicData.json is not valid JSON, so nothing can be saved until it is fixed by hand. ${(error as Error).message}`,
      500
    );
  }

  const problems = checkMusicData(data);
  if (problems.length > 0) {
    throw new EditError(
      `lib/musicData.json has problems that need fixing by hand first:\n${problems.join('\n')}`,
      500
    );
  }
  return data as MusicData;
}

async function writeMusicData(data: MusicData): Promise<void> {
  const problems = checkMusicData(data);
  if (problems.length > 0) {
    throw new EditError(`That change was not saved because it would break the page:\n${problems.join('\n')}`);
  }

  // Written beside the real file and moved into place, so the site never reads
  // a half-written file.
  const temp = `${DATA_FILE}.${process.pid}.tmp`;
  await fs.writeFile(temp, formatMusicData(data), 'utf8');
  await fs.rename(temp, DATA_FILE);
}

/**
 * Change the data. The file is read fresh each time, so an edit made by hand
 * between two saves is kept.
 */
export function mutate<T>(
  change: (data: MusicData) => T | Promise<T>
): Promise<{ data: MusicData; result: T; revision: number }> {
  return exclusive(async () => {
    const data = await readMusicData();
    const result = await change(data);
    // Kept in the order the page lists them, so the file reads the same
    // whichever order things were added in.
    data.releases.sort(byNewest);
    await writeMusicData(data);
    return { data, result, revision: nextRevision() };
  });
}

/** The folder a release's published files are in. */
export function publishedFolder(releaseId: string): string {
  return path.join(MUSIC_DIR, releaseId);
}

/** The folder a release's whole songs and full-size cover are in. */
export function mastersFolder(releaseId: string): string {
  return path.join(MASTERS_DIR, releaseId);
}

/** The file behind a site path such as /music/a/b.m4a, if it is inside public/music. */
export function publishedFile(sitePath: string): string | null {
  if (!sitePath.startsWith('/')) return null;
  const full = path.resolve(PUBLIC_DIR, `.${sitePath}`);
  return full.startsWith(MUSIC_DIR + path.sep) ? full : null;
}

/** The site path for a file inside public/. */
export function sitePath(file: string): string {
  return `/${path.relative(PUBLIC_DIR, file).split(path.sep).join('/')}`;
}

/**
 * Remove a folder the edit page made if it has been left empty, and then its
 * parents likewise, up to the three folders above. A folder with anything in
 * it is never touched.
 */
export async function pruneEmptyFolders(folder: string): Promise<void> {
  let current = folder;
  const inside = (root: string) => current.startsWith(root + path.sep);
  while (inside(MUSIC_DIR) || inside(MASTERS_DIR) || inside(REMOVED_DIR)) {
    try {
      await fs.rmdir(current);
    } catch {
      return;
    }
    current = path.dirname(current);
  }
}
