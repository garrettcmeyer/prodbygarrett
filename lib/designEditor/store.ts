import { promises as fs } from 'fs';
import path from 'path';
import type { Cover, DesignPiece } from '../designProjects';
import { checkDesignData, type DesignData } from '../designSchema';
import { formatDesignData } from './serialise';

/**
 * Reading and writing lib/designData.json for the edit page.
 *
 * Server only, and only ever loaded while the site runs on this computer: the
 * routes that use it are compiled out of a production build.
 */

const ROOT = process.cwd();

export const DATA_FILE = path.join(ROOT, 'lib', 'designData.json');
export const PUBLIC_DIR = path.join(ROOT, 'public');
/** The only folder the edit page ever writes media into. */
export const DESIGNS_DIR = path.join(PUBLIC_DIR, 'designs');
/**
 * Where a removed piece's files go. It is outside public/, so nothing in it is
 * served, and it ignores itself in git, so nothing in it is ever published.
 */
export const REMOVED_DIR = path.join(ROOT, 'removed-designs');

/** Something the person at the edit page can be told and can act on. */
export class EditError extends Error {
  constructor(
    message: string,
    readonly status = 400
  ) {
    super(message);
    this.name = 'EditError';
  }
}

// Each route is compiled into its own bundle with its own copy of this module,
// so the queue has to live somewhere they all share.
const shared = globalThis as typeof globalThis & {
  __designEditorQueue?: Promise<unknown>;
  __designEditorRevision?: number;
};

/**
 * A number that goes up with every saved change. Two answers can reach the
 * page out of order; the page keeps whichever carries the higher number. It
 * starts from the clock so that it also rises across a restart.
 */
export function currentRevision(): number {
  return (shared.__designEditorRevision ??= Date.now());
}

function nextRevision(): number {
  const next = Math.max(Date.now(), currentRevision() + 1);
  shared.__designEditorRevision = next;
  return next;
}

/** Run one change at a time, so two saves can never overwrite each other. */
function exclusive<T>(task: () => Promise<T>): Promise<T> {
  const run = (shared.__designEditorQueue ?? Promise.resolve()).then(task, task);
  shared.__designEditorQueue = run.catch(() => undefined);
  return run;
}

export async function readDesignData(): Promise<DesignData> {
  let text: string;
  try {
    text = await fs.readFile(DATA_FILE, 'utf8');
  } catch {
    throw new EditError('lib/designData.json is missing.', 500);
  }

  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new EditError(
      `lib/designData.json is not valid JSON, so nothing can be saved until it is fixed by hand. ${(error as Error).message}`,
      500
    );
  }

  const problems = checkDesignData(data);
  if (problems.length > 0) {
    throw new EditError(
      `lib/designData.json has problems that need fixing by hand first:\n${problems.join('\n')}`,
      500
    );
  }
  return data as DesignData;
}

export function coverFor(piece: DesignPiece): Cover {
  return piece.type === 'video'
    ? { type: 'video', src: piece.src, poster: piece.poster }
    : { type: 'image', src: piece.src };
}

/**
 * Put the data back into a state the site can show after a change: no empty
 * projects, every cover pointing at a piece that still exists, and no archive
 * entry for a piece that is gone or listed twice.
 */
export function settle(data: DesignData): void {
  data.projects = data.projects.filter((project) => project.pieces.length > 0);

  for (const project of data.projects) {
    const { cover } = project;
    const stillThere = project.pieces.some(
      (piece) =>
        piece.src === cover.src ||
        (piece.type === 'video' && cover.type === 'video' && piece.poster === cover.poster)
    );
    if (!stillThere) project.cover = coverFor(project.pieces[0]);
  }

  const known = new Set(data.projects.flatMap((project) => project.pieces.map((piece) => piece.id)));
  const seen = new Set<string>();
  data.archive = data.archive.filter((entry) => {
    if (!known.has(entry.id) || seen.has(entry.id)) return false;
    seen.add(entry.id);
    return true;
  });
}

async function writeDesignData(data: DesignData): Promise<void> {
  settle(data);
  const problems = checkDesignData(data);
  if (problems.length > 0) {
    throw new EditError(`That change was not saved because it would break the page:\n${problems.join('\n')}`);
  }

  // Written beside the real file and moved into place, so the site never reads
  // a half-written file.
  const temp = `${DATA_FILE}.${process.pid}.tmp`;
  await fs.writeFile(temp, formatDesignData(data), 'utf8');
  await fs.rename(temp, DATA_FILE);
}

/**
 * Change the data. The file is read fresh each time, so an edit made by hand
 * between two saves is kept.
 */
export function mutate<T>(
  change: (data: DesignData) => T | Promise<T>
): Promise<{ data: DesignData; result: T; revision: number }> {
  return exclusive(async () => {
    const data = await readDesignData();
    const result = await change(data);
    await writeDesignData(data);
    return { data, result, revision: nextRevision() };
  });
}

/** The file behind a site path such as /designs/a/b.png, if it is inside public/designs. */
export function diskPath(sitePath: string): string | null {
  if (!sitePath.startsWith('/')) return null;
  const full = path.resolve(PUBLIC_DIR, `.${sitePath}`);
  return full.startsWith(DESIGNS_DIR + path.sep) ? full : null;
}

/** The site path for a file inside public/. */
export function sitePath(file: string): string {
  return `/${path.relative(PUBLIC_DIR, file).split(path.sep).join('/')}`;
}

export async function exists(file: string): Promise<boolean> {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

/** Move a file, including across disks, without ever replacing another one. */
export async function moveFile(from: string, to: string): Promise<void> {
  if (await exists(to)) throw new EditError(`There is already a file at ${path.relative(ROOT, to)}.`, 500);
  await fs.mkdir(path.dirname(to), { recursive: true });
  try {
    await fs.rename(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
    await fs.copyFile(from, to);
    await fs.unlink(from);
  }
}

/** A path like `wanted`, with a number added if something is already there. */
export async function freePath(wanted: string): Promise<string> {
  const { dir, name, ext } = path.parse(wanted);
  let candidate = wanted;
  for (let n = 2; await exists(candidate); n++) {
    candidate = path.join(dir, `${name}-${n}${ext}`);
  }
  return candidate;
}

/**
 * Remove a folder inside public/designs if it has been left empty, and then
 * its parents likewise. A folder with anything in it is never touched.
 */
export async function pruneEmptyFolders(folder: string): Promise<void> {
  let current = folder;
  while (current.startsWith(DESIGNS_DIR + path.sep)) {
    try {
      await fs.rmdir(current);
    } catch {
      return;
    }
    current = path.dirname(current);
  }
}

/** A path relative to the project, for messages. */
export function shortPath(file: string): string {
  return path.relative(ROOT, file);
}
