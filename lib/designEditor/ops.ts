import { promises as fs } from 'fs';
import path from 'path';
import { featurePieceIds, type ArchiveEntry } from '../designArchive';
import type { Capability, DesignPiece, DesignProject } from '../designProjects';
import {
  ID_PATTERN,
  isCapability,
  isFocus,
  isHexColour,
  isTileShape,
  shapeForSize,
  slugify,
  titleFromFileName,
  type DesignData,
} from '../designSchema';
import { ACCEPTED_NAMES, endingOf, kindOf } from './accepts';
import { averageColour, probe, writePoster, writePreview, writeWebVideo } from './media';
import type { OpResult, UploadDetails, UploadResult } from './types';
import {
  coverFor,
  DESIGNS_DIR,
  diskPath,
  EditError,
  exists,
  freePath,
  moveFile,
  mutate,
  pruneEmptyFolders,
  REMOVED_DIR,
  settle,
  shortPath,
  sitePath,
} from './store';

/**
 * Everything the edit page can do to the work: add a file, change what is
 * said about a piece or a project, rearrange the archive, and take work off
 * the site. Each one checks what it was sent before it touches anything.
 */

// ---------------------------------------------------------------------------
// Reading what the page sent
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Trimmed text within a length, or a complaint that names the field. */
function text(input: unknown, field: string, max: number, required = false): string {
  const value = input === undefined || input === null ? '' : input;
  if (typeof value !== 'string') throw new EditError(`${field} must be text.`);
  const trimmed = value.replace(/\s+/g, ' ').trim();
  if (required && !trimmed) throw new EditError(`${field} cannot be empty.`);
  if (trimmed.length > max) throw new EditError(`${field} is too long (${max} characters at most).`);
  return trimmed;
}

/** Like `text`, but keeps the line breaks of a longer passage. */
function passage(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string') throw new EditError(`${field} must be text.`);
  const trimmed = value.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (trimmed.length > max) throw new EditError(`${field} is too long (${max} characters at most).`);
  return trimmed;
}

function capabilities(value: unknown, field: string): Capability[] {
  if (!Array.isArray(value) || !value.every(isCapability)) {
    throw new EditError(`${field} has a filter the page does not have.`);
  }
  return Array.from(new Set(value));
}

function year(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1900 || value > 2100) {
    throw new EditError('Year must be a four-digit year.');
  }
  return value;
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((item) => b.includes(item));
}

function findProject(data: DesignData, id: unknown): DesignProject {
  const project = data.projects.find((item) => item.id === id);
  if (!project) throw new EditError('That project is no longer in the data. Reload the page.', 404);
  return project;
}

function findPiece(data: DesignData, id: unknown): { project: DesignProject; piece: DesignPiece } {
  for (const project of data.projects) {
    const piece = project.pieces.find((item) => item.id === id);
    if (piece) return { project, piece };
  }
  throw new EditError('That piece is no longer in the data. Reload the page.', 404);
}

/** `wanted`, or `wanted-2`, `wanted-3`… until `taken` no longer has it. */
function freeId(wanted: string, taken: Set<string>): string {
  let candidate = wanted;
  for (let n = 2; taken.has(candidate); n++) candidate = `${wanted}-${n}`;
  return candidate;
}

// ---------------------------------------------------------------------------
// Adding a file
// ---------------------------------------------------------------------------

function readUploadDetails(input: unknown): UploadDetails {
  if (!isRecord(input)) throw new EditError('The upload came without its details.');
  const name = text(input.name, 'File name', 255, true);
  const details: UploadDetails = { name };

  if (input.title !== undefined) details.title = text(input.title, 'Title', 140);
  if (isRecord(input.shown)) {
    const { width, height } = input.shown;
    if (typeof width === 'number' && typeof height === 'number' && width > 0 && height > 0) {
      details.shown = { width, height };
    }
  }

  if (typeof input.projectId === 'string') {
    details.projectId = input.projectId;
  } else if (isRecord(input.newProject)) {
    const fields = input.newProject;
    details.newProject = {
      title: text(fields.title, 'Project title', 120, true),
      client: text(fields.client, 'Client', 120, true),
      discipline: fields.discipline === undefined ? '' : text(fields.discipline, 'Kind of work', 80),
      year: fields.year === undefined || fields.year === null ? undefined : year(fields.year),
      capabilities:
        fields.capabilities === undefined ? [] : capabilities(fields.capabilities, 'Shown under'),
    };
  } else {
    throw new EditError('Choose a project for this file, or name a new one.');
  }
  return details;
}

interface Prepared {
  kind: 'image' | 'video';
  width: number;
  height: number;
  tone: string;
  hasAudio: boolean;
  /** Files ready to be moved into the project folder, and the ending each gets. */
  files: { main: string; poster?: string; preview?: string };
  mainExt: string;
  notes: string[];
}

/** Measure a file and make everything a piece needs, without touching the site yet. */
async function prepare(tempFile: string, details: UploadDetails): Promise<Prepared> {
  const kind = kindOf(details.name);
  if (!kind) {
    throw new EditError(
      `${endingOf(details.name) || 'This kind of file'} cannot go on the page. Export it as one of: ${ACCEPTED_NAMES}.`,
      415
    );
  }

  const info = await probe(tempFile);
  const notes: string[] = [];

  if (kind === 'image') {
    let { width, height } = info;
    const shown = details.shown;
    // A photo saved on its side is drawn upright by the browser. Go by that.
    if (shown && width !== height && shown.width === height && shown.height === width) {
      [width, height] = [height, width];
    }
    return {
      kind,
      width,
      height,
      tone: await averageColour(tempFile),
      hasAudio: false,
      files: { main: tempFile },
      mainExt: endingOf(details.name),
      notes,
    };
  }

  const folder = path.dirname(tempFile);
  const main = path.join(folder, 'web.mp4');
  const poster = path.join(folder, 'poster.jpg');
  const preview = path.join(folder, 'preview.mp4');

  const web = await writeWebVideo(tempFile, main, info);
  if (web.note) notes.push(web.note);
  // What was written is what the page will show, so measure that.
  const final = await probe(main);
  await writePoster(main, poster, final);
  await writePreview(main, preview);

  return {
    kind,
    width: final.width,
    height: final.height,
    tone: await averageColour(poster),
    hasAudio: final.audioCodec !== null,
    files: { main, poster, preview },
    mainExt: '.mp4',
    notes,
  };
}

/** The folder a project's files live in, taken from where its first piece is. */
function folderOf(project: DesignProject): string | null {
  const first = diskPath(project.pieces[0]?.src ?? '');
  return first ? path.dirname(first) : null;
}

/**
 * Add an uploaded file to the site as a new piece, in an existing project or
 * as the first piece of a new one. `tempFile` is the upload as it arrived.
 */
export async function addUpload(tempFile: string, input: unknown): Promise<UploadResult> {
  const details = readUploadDetails(input);
  const prepared = await prepare(tempFile, details);

  const placed: string[] = [];
  try {
    const { data, result, revision } = await mutate(async (data) => {
      const takenProjects = new Set(data.projects.map((project) => project.id));
      const takenPieces = new Set(data.projects.flatMap((project) => project.pieces.map((piece) => piece.id)));

      let project: DesignProject;
      let folder: string;
      if (details.projectId !== undefined) {
        project = findProject(data, details.projectId);
        folder = folderOf(project) ?? path.join(DESIGNS_DIR, slugify(project.client) || 'work', project.id);
      } else {
        const fields = details.newProject!;
        const id = freeId(slugify(fields.title) || 'project', takenProjects);
        const orders = data.projects.map((item) => item.order ?? 0);
        project = {
          id,
          slug: id,
          order: Math.max(0, ...orders) + 1,
          title: fields.title,
          client: fields.client,
          discipline: fields.discipline ?? '',
          capabilities: fields.capabilities ?? [],
          year: fields.year,
          // Replaced below, once the first piece exists.
          cover: { type: 'image', src: '/' },
          description: '',
          pieces: [],
        };
        folder = path.join(DESIGNS_DIR, slugify(fields.client) || 'work', id);
        data.projects.push(project);
      }

      if (!folder.startsWith(DESIGNS_DIR + path.sep)) {
        throw new EditError('That project keeps its files outside public/designs, so nothing can be added to it here.');
      }

      // One free name for the piece's files, so they stay together.
      const wanted = slugify(path.parse(details.name).name) || 'piece';
      let base = wanted;
      const clash = async (name: string) =>
        (await exists(path.join(folder, `${name}${prepared.mainExt}`))) ||
        (await exists(path.join(folder, `${name}-poster.jpg`))) ||
        (await exists(path.join(folder, `${name}-preview.mp4`)));
      for (let n = 2; await clash(base); n++) base = `${wanted}-${n}`;

      const main = path.join(folder, `${base}${prepared.mainExt}`);
      await moveFile(prepared.files.main, main);
      placed.push(main);

      const id = freeId(slugify(`${project.id}-${base}`, 80), takenPieces);
      const title = details.title || titleFromFileName(details.name);
      const common = {
        id,
        title,
        width: prepared.width,
        height: prepared.height,
        tone: prepared.tone,
      };

      let piece: DesignPiece;
      if (prepared.kind === 'video') {
        const poster = path.join(folder, `${base}-poster.jpg`);
        const preview = path.join(folder, `${base}-preview.mp4`);
        await moveFile(prepared.files.poster!, poster);
        placed.push(poster);
        await moveFile(prepared.files.preview!, preview);
        placed.push(preview);
        piece = {
          ...common,
          type: 'video',
          src: sitePath(main),
          poster: sitePath(poster),
          preview: sitePath(preview),
          ...(prepared.hasAudio ? { hasAudio: true } : {}),
          // A film inside a project of stills still belongs under Motion.
          ...(project.capabilities.includes('motion')
            ? {}
            : { capabilities: [...project.capabilities, 'motion' as const] }),
        };
      } else {
        piece = { ...common, type: 'image', src: sitePath(main) };
      }

      if (project.pieces.length === 0) project.cover = coverFor(piece);
      project.pieces.push(piece);
      data.archive.push({ id, shape: shapeForSize(prepared.width, prepared.height) });

      return { projectId: project.id, pieceId: id };
    });

    return { data, revision, ...result, notes: prepared.notes };
  } catch (error) {
    // Nothing was saved, so nothing should be left behind either.
    await Promise.all(placed.map((file) => fs.unlink(file).catch(() => undefined)));
    for (const file of placed) await pruneEmptyFolders(path.dirname(file));
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Taking work off the site
// ---------------------------------------------------------------------------

/** Every file the data still points at. */
function filesInUse(data: DesignData): Set<string> {
  const used = new Set<string>();
  for (const project of data.projects) {
    used.add(project.cover.src);
    if (project.cover.poster) used.add(project.cover.poster);
    for (const piece of project.pieces) {
      used.add(piece.src);
      if (piece.type === 'video') {
        used.add(piece.poster);
        if (piece.preview) used.add(piece.preview);
      }
    }
  }
  return used;
}

/**
 * Move files out of public/ into removed-designs/, keeping their folders, and
 * return how to put them back. Files anywhere else are left alone.
 */
async function setAside(sitePaths: string[], moved: Array<{ from: string; to: string }>): Promise<void> {
  await fs.mkdir(REMOVED_DIR, { recursive: true });
  const ignore = path.join(REMOVED_DIR, '.gitignore');
  if (!(await exists(ignore))) {
    await fs.writeFile(
      ignore,
      '# Files taken off the site by the edit page. Kept here so nothing is lost,\n# and ignored so none of it is ever published.\n*\n'
    );
  }

  for (const item of sitePaths) {
    const from = diskPath(item);
    if (!from || !(await exists(from))) continue;
    const to = await freePath(path.join(REMOVED_DIR, path.relative(DESIGNS_DIR, from)));
    await moveFile(from, to);
    moved.push({ from, to });
  }
}

async function removePieces(ids: string[], data: DesignData): Promise<string[]> {
  const going: string[] = [];
  for (const project of data.projects) {
    for (const piece of project.pieces) {
      if (!ids.includes(piece.id)) continue;
      going.push(piece.src);
      if (piece.type === 'video') {
        going.push(piece.poster);
        if (piece.preview) going.push(piece.preview);
      }
    }
    project.pieces = project.pieces.filter((piece) => !ids.includes(piece.id));
  }
  settle(data);
  const used = filesInUse(data);
  return Array.from(new Set(going)).filter((item) => !used.has(item));
}

/**
 * Take pieces off the site. Their files leave public/ so they stop being
 * served, and go to removed-designs/ rather than being deleted.
 */
async function remove(ids: (data: DesignData) => string[]): Promise<OpResult> {
  // Filled in as each file moves, so a failure part-way can still be undone.
  const moved: Array<{ from: string; to: string }> = [];
  try {
    const { data, revision } = await mutate(async (data) => {
      const going = ids(data);
      if (going.some((id) => featurePieceIds.includes(id))) {
        throw new EditError(
          'This is one of the pieces the Santa Cruz feature is built from. The feature is laid out in code, so it has to be changed there before the piece can go.'
        );
      }
      await setAside(await removePieces(going, data), moved);
    });
    for (const item of moved) await pruneEmptyFolders(path.dirname(item.from));
    return { data, revision, moved: moved.map((item) => shortPath(item.to)) };
  } catch (error) {
    // The data was not saved, so the files go back where they were.
    for (const item of moved) await moveFile(item.to, item.from).catch(() => undefined);
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Changes
// ---------------------------------------------------------------------------

function patchPiece(project: DesignProject, piece: DesignPiece, patch: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(patch)) {
    switch (key) {
      case 'title':
        piece.title = text(value, 'Title', 140, true);
        break;
      case 'discipline': {
        const next = value === null ? '' : text(value, 'Kind of work', 80);
        if (next && next !== project.discipline) piece.discipline = next;
        else delete piece.discipline;
        break;
      }
      case 'capabilities': {
        const next = value === null ? project.capabilities : capabilities(value, 'Shown under');
        if (sameSet(next, project.capabilities)) delete piece.capabilities;
        else piece.capabilities = next;
        break;
      }
      case 'mat':
        if (value === null) delete piece.mat;
        else if (isHexColour(value)) piece.mat = value;
        else throw new EditError('The mat must be a hex colour.');
        break;
      case 'focus':
        if (value === null) delete piece.focus;
        else if (isFocus(value)) piece.focus = value;
        else throw new EditError('That is not a position the crop can use.');
        break;
      case 'previewStart':
        if (piece.type !== 'video') throw new EditError('Only a video has a starting point.');
        if (value === null || value === 0) delete piece.previewStart;
        else if (typeof value === 'number' && Number.isFinite(value) && value > 0 && value < 36_000) {
          piece.previewStart = Math.round(value * 100) / 100;
        } else throw new EditError('The starting point must be a number of seconds.');
        break;
      default:
        throw new EditError(`A piece has nothing called "${key}" to change.`);
    }
  }
}

function patchProject(project: DesignProject, patch: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(patch)) {
    switch (key) {
      case 'title':
        project.title = text(value, 'Project title', 120, true);
        break;
      case 'client':
        project.client = text(value, 'Client', 120, true);
        break;
      case 'discipline':
        project.discipline = text(value, 'Kind of work', 80);
        break;
      case 'description':
        project.description = passage(value, 'Description', 2000);
        break;
      case 'year':
        if (value === null) delete project.year;
        else project.year = year(value);
        break;
      case 'capabilities':
        project.capabilities = capabilities(value, 'Shown under');
        break;
      case 'role': {
        const next = value === null ? '' : text(value, 'Role', 160);
        if (next) project.role = next;
        else delete project.role;
        break;
      }
      case 'tools': {
        if (!Array.isArray(value) || value.length > 20) throw new EditError('Tools must be a short list of names.');
        const next = value.map((item) => text(item, 'A tool', 60)).filter(Boolean);
        if (next.length > 0) project.tools = next;
        else delete project.tools;
        break;
      }
      default:
        throw new EditError(`A project has nothing called "${key}" to change.`);
    }
  }
  // A piece that says the same as its project does not need to say it.
  for (const piece of project.pieces) {
    if (piece.capabilities && sameSet(piece.capabilities, project.capabilities)) delete piece.capabilities;
    if (piece.discipline !== undefined && piece.discipline === project.discipline) delete piece.discipline;
  }
}

function readArchive(value: unknown): ArchiveEntry[] {
  if (!Array.isArray(value) || value.length > 5000) throw new EditError('The new order did not arrive as a list.');
  return value.map((entry) => {
    if (!isRecord(entry) || typeof entry.id !== 'string' || !ID_PATTERN.test(entry.id)) {
      throw new EditError('The new order names something that is not a piece.');
    }
    if (entry.shape !== undefined && !isTileShape(entry.shape)) {
      throw new EditError('The new order asks for a tile size the grid does not have.');
    }
    return entry.shape === undefined ? { id: entry.id } : { id: entry.id, shape: entry.shape };
  });
}

/** Apply one change sent by the edit page. */
export async function applyOp(input: unknown): Promise<OpResult> {
  if (!isRecord(input) || typeof input.op !== 'string') throw new EditError('That is not a change the page can make.');

  switch (input.op) {
    case 'arrange': {
      const archive = readArchive(input.archive);
      const { data, revision } = await mutate((data) => {
        // Anything the page did not list keeps its place after what it did.
        const listed = new Set(archive.map((entry) => entry.id));
        data.archive = [...archive, ...data.archive.filter((entry) => !listed.has(entry.id))];
      });
      return { data, revision };
    }

    case 'updatePiece': {
      if (!isRecord(input.patch)) throw new EditError('Nothing to change was sent.');
      const patch = input.patch;
      const { data, revision } = await mutate((data) => {
        const { project, piece } = findPiece(data, input.id);
        patchPiece(project, piece, patch);
      });
      return { data, revision };
    }

    case 'updateProject': {
      if (!isRecord(input.patch)) throw new EditError('Nothing to change was sent.');
      const patch = input.patch;
      const { data, revision } = await mutate((data) => {
        patchProject(findProject(data, input.id), patch);
      });
      return { data, revision };
    }

    case 'removePiece':
      return remove((data) => [findPiece(data, input.id).piece.id]);

    case 'removeProject':
      return remove((data) => findProject(data, input.id).pieces.map((piece) => piece.id));

    default:
      throw new EditError('That is not a change the page can make.');
  }
}
