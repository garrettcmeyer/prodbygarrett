import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { endingOf } from '../designEditor/accepts';
import { averageColour } from '../designEditor/media';
import { EditError, exists, freePath, moveFile, shortPath } from '../designEditor/store';
import { ID_PATTERN, slugify, titleFromFileName } from '../designSchema';
import {
  formatTime,
  isDate,
  isLink,
  today,
  type MusicCover,
  type MusicData,
  type MusicRelease,
  type MusicTrack,
} from '../musicSchema';
import { AUDIO_NAMES, COVER_NAMES, kindOf } from './accepts';
import {
  fingerprint,
  levelsOf,
  probeAudio,
  readLevels,
  rememberLevels,
  round2,
  settleCut,
  SHORTEST_CUT,
  startingCut,
  tailOf,
  waveOf,
  writeCover,
  writeCut,
  type AudioInfo,
} from './media';
import {
  mastersFolder,
  mutate,
  pruneEmptyFolders,
  publishedFile,
  publishedFolder,
  readMusicData,
  REMOVED_DIR,
  sitePath,
} from './store';
import type { Levels, MasterInfo, OpResult, UploadDetails, UploadResult } from './types';

/**
 * Everything the music edit page can do: add a song or a cover, change what
 * is said about a release, publish a different part of a song, and take a
 * release off the site. Each one checks what it was sent before it touches
 * anything.
 *
 * A release has two folders. public/music/<id> holds what is published: the
 * cut of each song and a copy of the cover. music-masters/<id> holds what
 * those were made from, and is never served.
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

function findRelease(data: MusicData, id: unknown): MusicRelease {
  const release = data.releases.find((item) => item.id === id);
  if (!release) throw new EditError('That release is no longer in the data. Reload the page.', 404);
  return release;
}

function findTrack(data: MusicData, releaseId: unknown, trackId: unknown): { release: MusicRelease; track: MusicTrack } {
  const release = findRelease(data, releaseId);
  const track = release.tracks.find((item) => item.id === trackId);
  if (!track) throw new EditError('That track is no longer in the data. Reload the page.', 404);
  return { release, track };
}

/** `wanted`, or `wanted-2`, `wanted-3`… until `taken` no longer has it. */
function freeId(wanted: string, taken: Set<string>): string {
  let candidate = wanted;
  for (let n = 2; taken.has(candidate); n++) candidate = `${wanted}-${n}`;
  return candidate;
}

async function holdsFiles(folder: string): Promise<boolean> {
  try {
    return (await fs.readdir(folder)).some((name) => !name.startsWith('.'));
  } catch {
    return false;
  }
}

/**
 * An id for a new release. Besides being unused in the data, it must not name
 * a folder that still has files in it, or two releases' files would mix.
 */
async function freeReleaseId(wanted: string, data: MusicData): Promise<string> {
  const taken = new Set(data.releases.map((release) => release.id));
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? wanted : `${wanted}-${n}`;
    if (taken.has(candidate)) continue;
    if ((await holdsFiles(publishedFolder(candidate))) || (await holdsFiles(mastersFolder(candidate)))) continue;
    return candidate;
  }
}

/** A file's own name as it was on the disk it came from, made safe to keep. */
function safeName(name: string): string {
  const base = name
    .slice(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1)
    .replace(/[\u0000-\u001f]/g, '')
    .replace(/^\.+/, '')
    .trim();
  if (!base) return 'file';
  const { name: stem, ext } = path.parse(base);
  return `${stem.slice(0, 150)}${ext.slice(0, 12)}`;
}

function readUploadDetails(input: unknown): UploadDetails {
  if (!isRecord(input)) throw new EditError('The upload came without its details.');
  const name = text(input.name, 'File name', 255, true);
  const title = input.title === undefined ? undefined : text(input.title, 'Title', 140) || undefined;
  const need = (value: unknown, what: string): string => {
    if (typeof value !== 'string' || !ID_PATTERN.test(value)) throw new EditError(`The upload did not say which ${what} it is for.`);
    return value;
  };

  switch (input.as) {
    case 'release':
      return { name, as: 'release', ...(title ? { title } : {}), ...(input.several === true ? { several: true } : {}) };
    case 'track':
      return { name, as: 'track', release: need(input.release, 'release'), ...(title ? { title } : {}) };
    case 'audio':
      return { name, as: 'audio', release: need(input.release, 'release'), track: need(input.track, 'track') };
    case 'cover':
      return { name, as: 'cover', release: need(input.release, 'release') };
    default:
      throw new EditError('The upload did not say what it is for.');
  }
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

/** Every published file the data still points at, as site paths. */
function publishedInUse(data: MusicData): Set<string> {
  const used = new Set<string>();
  for (const release of data.releases) {
    if (release.cover) used.add(release.cover.src);
    for (const track of release.tracks) used.add(track.preview);
  }
  return used;
}

/**
 * Delete a published file that nothing points at any more. Only a cut or a
 * shown cover ever goes this way: both are made from a file that is kept, so
 * either can be made again.
 */
async function dropPublished(path_: string | undefined, data: MusicData): Promise<void> {
  if (!path_ || publishedInUse(data).has(path_)) return;
  const file = publishedFile(path_);
  if (!file) return;
  await fs.unlink(file).catch(() => undefined);
  await pruneEmptyFolders(path.dirname(file));
}

/** A new folder inside removed-music, which is made (and told to ignore itself) on first use. */
async function removedFolder(name: string): Promise<string> {
  await fs.mkdir(REMOVED_DIR, { recursive: true });
  const ignore = path.join(REMOVED_DIR, '.gitignore');
  if (!(await exists(ignore))) {
    await fs.writeFile(
      ignore,
      '# Songs and covers taken off the site by the edit page. Kept here so nothing is\n# lost, and ignored so none of it is ever published.\n*\n'
    );
  }
  return freePath(path.join(REMOVED_DIR, name));
}

interface Move {
  from: string;
  to: string;
}

/** Undo a set of moves, last first. Used when a change could not be saved. */
async function moveBack(moved: Move[]): Promise<void> {
  for (const item of [...moved].reverse()) await moveFile(item.to, item.from).catch(() => undefined);
}

/** Where a release's files are: what is published, and what that was made from. */
interface Files {
  published: string[];
  masters: string[];
}

function filesOfTrack(release: MusicRelease, track: MusicTrack): Files {
  const published = publishedFile(track.preview);
  return {
    published: published ? [published] : [],
    masters: [path.join(mastersFolder(release.id), track.master)],
  };
}

function filesOfRelease(release: MusicRelease): Files {
  const files: Files = { published: [], masters: [] };
  const cover = release.cover ? publishedFile(release.cover.src) : null;
  if (cover) files.published.push(cover);
  if (release.cover?.source) files.masters.push(path.join(mastersFolder(release.id), release.cover.source));
  for (const track of release.tracks) {
    const own = filesOfTrack(release, track);
    files.published.push(...own.published);
    files.masters.push(...own.masters);
  }
  return {
    published: Array.from(new Set(files.published)),
    masters: Array.from(new Set(files.masters)),
  };
}

/** Move files out of the site into a folder in removed-music. A file that is already gone is skipped. */
async function carryOut(files: Files, folder: string, moved: Move[]): Promise<void> {
  const groups: Array<[string[], string]> = [
    [files.published, 'published'],
    [files.masters, 'masters'],
  ];
  for (const [list, part] of groups) {
    for (const from of list) {
      if (!(await exists(from))) continue;
      const to = path.join(folder, part, path.basename(from));
      await moveFile(from, to);
      moved.push({ from, to });
    }
  }
}

/** The opposite of carryOut: move files from a folder in removed-music back to where they belong. */
async function carryBack(files: Files, folder: string, moved: Move[]): Promise<void> {
  const groups: Array<[string[], string]> = [
    [files.published, 'published'],
    [files.masters, 'masters'],
  ];
  for (const [list, part] of groups) {
    for (const to of list) {
      const from = path.join(folder, part, path.basename(to));
      if (!(await exists(from))) continue;
      await moveFile(from, to);
      moved.push({ from, to });
    }
  }
}

async function tidyRemoved(folder: string): Promise<void> {
  await pruneEmptyFolders(path.join(folder, 'published'));
  await pruneEmptyFolders(path.join(folder, 'masters'));
  await pruneEmptyFolders(folder);
}

// ---------------------------------------------------------------------------
// Cutting
// ---------------------------------------------------------------------------

interface Made {
  start: number;
  end: number;
  duration: number;
  wave: string;
  /** The cut, waiting in a temporary folder. */
  file: string;
  /** See fingerprint in media.ts. */
  print: string;
}

/** Cut a song into `folder` and measure what came out, without touching the site yet. */
async function makeCut(
  song: string,
  info: AudioInfo,
  levels: Levels,
  cut: { start: number; end: number },
  folder: string
): Promise<Made> {
  const file = path.join(folder, 'cut.m4a');
  const duration = await writeCut(song, file, info, cut.start, cut.end);
  return {
    ...cut,
    duration,
    // Drawn to the end of the fade, so the drawing and the sound are the same length.
    wave: waveOf(levels, cut.start, cut.end + tailOf(cut.end, info.duration)),
    file,
    print: await fingerprint(file),
  };
}

/**
 * Put a cut where the site serves it and return its site path. The name
 * carries the cut's fingerprint, so a browser never plays an old cut from its
 * cache under a new one's name.
 */
async function placeCut(releaseId: string, trackId: string, made: Made, placed: string[]): Promise<string> {
  const target = path.join(publishedFolder(releaseId), `${trackId}-${made.print}.m4a`);
  if (!(await exists(target))) {
    await moveFile(made.file, target);
    placed.push(target);
  }
  return sitePath(target);
}

/** Take back files that were put in place for a change that then could not be saved. */
async function unplace(placed: string[]): Promise<void> {
  await Promise.all(placed.map((file) => fs.unlink(file).catch(() => undefined)));
  for (const file of placed) await pruneEmptyFolders(path.dirname(file));
}

/** The whole song a track was cut from, or a complaint that says where it should be. */
async function songOf(release: MusicRelease, track: MusicTrack): Promise<string> {
  const song = path.join(mastersFolder(release.id), track.master);
  if (!(await exists(song))) {
    throw new EditError(
      `The whole song for "${track.title}" is not on this computer. It should be at ${shortPath(song)}. Until it is, its preview cannot be changed; "Replace the audio" gives it a new file.`,
      409
    );
  }
  return song;
}

/** A whole song's length and levels, for the page to draw. */
export async function masterInfo(releaseId: unknown, trackId: unknown): Promise<MasterInfo> {
  const { release, track } = findTrack(await readMusicData(), releaseId, trackId);
  const song = await songOf(release, track);
  const info = await probeAudio(song);
  return { length: round2(info.duration), levels: await levelsOf(song, info.duration) };
}

/** The file of a whole song, for the page to play while a cut is chosen. */
export async function masterFile(releaseId: unknown, trackId: unknown): Promise<string> {
  const { release, track } = findTrack(await readMusicData(), releaseId, trackId);
  return songOf(release, track);
}

async function recut(input: Record<string, unknown>): Promise<OpResult> {
  const before = findTrack(await readMusicData(), input.release, input.track);
  const song = await songOf(before.release, before.track);
  const info = await probeAudio(song);
  const cut = settleCut(input.start, input.end, info.duration);
  const levels = await levelsOf(song, info.duration);

  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'music-edit-'));
  const placed: string[] = [];
  try {
    const made = await makeCut(song, info, levels, cut, folder);
    const { data, result, revision } = await mutate(async (data) => {
      const { release, track } = findTrack(data, input.release, input.track);
      if (track.master !== before.track.master) {
        throw new EditError('That song was given a new file while its preview was being made. Try again.', 409);
      }
      const old = track.preview;
      track.preview = await placeCut(release.id, track.id, made, placed);
      track.duration = made.duration;
      track.wave = made.wave;
      track.length = round2(info.duration);
      track.start = made.start;
      track.end = made.end;
      return old;
    });
    await dropPublished(result, data);
    return { data, revision };
  } catch (error) {
    await unplace(placed);
    throw error;
  } finally {
    await fs.rm(folder, { recursive: true, force: true }).catch(() => undefined);
  }
}

// ---------------------------------------------------------------------------
// Adding a file
// ---------------------------------------------------------------------------

async function addSong(
  tempFile: string,
  details: Extract<UploadDetails, { as: 'release' | 'track' | 'audio' }>
): Promise<UploadResult> {
  const folder = path.dirname(tempFile);
  const info = await probeAudio(tempFile);
  if (info.duration < SHORTEST_CUT) throw new EditError('That file is under a second long.', 422);
  const levels = await readLevels(tempFile, info.duration);

  // A new file for a song that is already here keeps the cut the song had,
  // when the new file is long enough for it. Anything else starts from a guess.
  let cut = startingCut(levels, info.duration);
  let keptCut = false;
  if (details.as === 'audio') {
    const { track } = findTrack(await readMusicData(), details.release, details.track);
    if (track.end <= info.duration) {
      cut = { start: track.start, end: track.end };
      keptCut = true;
    }
  }
  const made = await makeCut(tempFile, info, levels, cut, folder);

  const placed: string[] = [];
  try {
    const { data, result, revision } = await mutate(async (data) => {
      let release: MusicRelease;
      let replaced: { preview: string; song: string } | null = null;
      let track: MusicTrack | null = null;

      if (details.as === 'release') {
        const title = details.title ?? info.title ?? titleFromFileName(details.name);
        release = {
          id: await freeReleaseId(slugify(title) || 'release', data),
          title,
          artist: info.artist ?? '',
          credits: '',
          released: today(),
          tracks: [],
        };
        data.releases.push(release);
      } else {
        release = findRelease(data, details.release);
        if (details.as === 'audio') track = findTrack(data, details.release, details.track).track;
      }

      const song = await freePath(path.join(mastersFolder(release.id), safeName(details.name)));
      await moveFile(tempFile, song);
      placed.push(song);

      if (track) {
        replaced = { preview: track.preview, song: path.join(mastersFolder(release.id), track.master) };
      } else {
        // A single is one song called what the release is called. A song on a
        // longer release has a name of its own.
        const title =
          details.as === 'track'
            ? (details.title ?? info.title ?? titleFromFileName(details.name))
            : details.as === 'release' && details.several
              ? (info.title ?? titleFromFileName(details.name))
              : release.title;
        track = {
          id: freeId(slugify(title) || 'track', new Set(release.tracks.map((item) => item.id))),
          title,
          preview: '/',
          duration: 0,
          wave: '00',
          master: '',
          length: 0,
          start: 0,
          end: 0,
        };
        release.tracks.push(track);
      }

      track.preview = await placeCut(release.id, track.id, made, placed);
      track.duration = made.duration;
      track.wave = made.wave;
      track.master = path.basename(song);
      track.length = round2(info.duration);
      track.start = made.start;
      track.end = made.end;

      return { releaseId: release.id, trackId: track.id, song, replaced };
    });

    await rememberLevels(result.song, levels).catch(() => undefined);

    const notes: string[] = [];
    if (!keptCut) {
      notes.push(
        info.duration <= made.end - made.start + 0.01
          ? 'The whole file is published, because it is no longer than a preview would be.'
          : `The preview starts at ${formatTime(made.start)}, the first stretch about as loud as the song gets. Move it if another part is better.`
      );
    }
    if (result.replaced) {
      await dropPublished(result.replaced.preview, data);
      if (await exists(result.replaced.song)) {
        const aside = await removedFolder(`${result.releaseId}-${result.trackId}-audio`);
        await moveFile(result.replaced.song, path.join(aside, path.basename(result.replaced.song)));
        notes.push(`The file it was made from before is in ${shortPath(aside)}.`);
      }
      if (keptCut) notes.push('The preview is the same stretch as before, taken from the new file.');
    }

    return { data, revision, releaseId: result.releaseId, trackId: result.trackId, notes };
  } catch (error) {
    // Nothing was saved, so nothing should be left behind either.
    await unplace(placed);
    throw error;
  }
}

async function addCover(tempFile: string, details: Extract<UploadDetails, { as: 'cover' }>): Promise<UploadResult> {
  const shown = await writeCover(tempFile, path.dirname(tempFile));
  const tone = await averageColour(shown.file);
  const print = await fingerprint(shown.file);

  const placed: string[] = [];
  try {
    const { data, result, revision } = await mutate(async (data) => {
      const release = findRelease(data, details.release);
      const old: MusicCover | undefined = release.cover;

      const source = await freePath(path.join(mastersFolder(release.id), safeName(details.name)));
      await moveFile(tempFile, source);
      placed.push(source);

      const target = path.join(publishedFolder(release.id), `cover-${print}${path.extname(shown.file)}`);
      if (!(await exists(target))) {
        await moveFile(shown.file, target);
        placed.push(target);
      }

      release.cover = { src: sitePath(target), tone, source: path.basename(source) };
      return { releaseId: release.id, old };
    });

    const notes = shown.note ? [shown.note] : [];
    const old = result.old;
    if (old) {
      await dropPublished(old.src, data);
      const before = old.source ? path.join(mastersFolder(result.releaseId), old.source) : null;
      if (before && (await exists(before))) {
        const aside = await removedFolder(`${result.releaseId}-cover`);
        await moveFile(before, path.join(aside, path.basename(before)));
        notes.push(`The cover it had before is in ${shortPath(aside)}.`);
      }
    }
    return { data, revision, releaseId: result.releaseId, notes };
  } catch (error) {
    await unplace(placed);
    throw error;
  }
}

/**
 * Add an uploaded file to the site: a song as a new release, as another track
 * or in place of a track's file, or a picture as a release's cover.
 * `tempFile` is the upload as it arrived.
 */
export async function addUpload(tempFile: string, input: unknown): Promise<UploadResult> {
  const details = readUploadDetails(input);
  const kind = kindOf(details.name);
  const ending = endingOf(details.name) || 'This kind of file';

  if (details.as === 'cover') {
    if (kind !== 'cover') {
      throw new EditError(`${ending} cannot be a cover. Export it as one of: ${COVER_NAMES}.`, 415);
    }
    return addCover(tempFile, details);
  }
  if (kind !== 'audio') {
    throw new EditError(`${ending} cannot be added as a song. Export it as one of: ${AUDIO_NAMES}.`, 415);
  }
  return addSong(tempFile, details);
}

// ---------------------------------------------------------------------------
// Taking work off the site, and putting it back
// ---------------------------------------------------------------------------

/**
 * Take a release or one of its tracks off the site. Its files leave public/
 * and music-masters/ and go to a folder in removed-music/, with a note of
 * what the data said, so it can be put back exactly as it was.
 */
async function remove(
  pick: (data: MusicData) => { release: MusicRelease; track?: MusicTrack }
): Promise<OpResult> {
  // Filled in as each file moves, so a failure part-way can still be undone.
  const moved: Move[] = [];
  const made: { folder?: string; record?: string } = {};
  try {
    const { data, result, revision } = await mutate(async (data) => {
      const { release, track } = pick(data);
      if (track && release.tracks.length === 1) {
        throw new EditError('A release needs at least one track. Take the whole release off instead.');
      }
      const folder = await removedFolder(track ? `${release.id}-${track.id}` : release.id);
      made.folder = folder;
      await carryOut(track ? filesOfTrack(release, track) : filesOfRelease(release), folder, moved);
      await fs.mkdir(folder, { recursive: true });

      if (track) {
        made.record = path.join(folder, 'track.json');
        const saved = { release: release.id, index: release.tracks.indexOf(track), track };
        await fs.writeFile(made.record, `${JSON.stringify(saved, null, 2)}\n`);
        release.tracks = release.tracks.filter((item) => item !== track);
      } else {
        made.record = path.join(folder, 'release.json');
        await fs.writeFile(made.record, `${JSON.stringify(release, null, 2)}\n`);
        data.releases = data.releases.filter((item) => item !== release);
      }
      return path.basename(folder);
    });
    for (const item of moved) await pruneEmptyFolders(path.dirname(item.from));
    return { data, revision, removedTo: result };
  } catch (error) {
    // The data was not saved, so the files go back where they were.
    await moveBack(moved);
    if (made.record) await fs.rm(made.record, { force: true }).catch(() => undefined);
    if (made.folder) await tidyRemoved(made.folder);
    throw error;
  }
}

/** Put back a release or a track that `remove` took off. */
async function restore(from: unknown): Promise<OpResult> {
  if (typeof from !== 'string' || !ID_PATTERN.test(from)) {
    throw new EditError('That is not something the edit page took off.');
  }
  const folder = path.join(REMOVED_DIR, from);
  const releaseRecord = path.join(folder, 'release.json');
  const trackRecord = path.join(folder, 'track.json');
  const record = (await exists(releaseRecord)) ? releaseRecord : (await exists(trackRecord)) ? trackRecord : null;
  if (!record) throw new EditError(`There is nothing to put back in ${shortPath(folder)}.`, 404);

  let saved: unknown;
  try {
    saved = JSON.parse(await fs.readFile(record, 'utf8'));
  } catch {
    throw new EditError(`${shortPath(record)} could not be read, so nothing was put back.`, 500);
  }

  const moved: Move[] = [];
  try {
    const { data, revision } = await mutate(async (data) => {
      if (record === releaseRecord) {
        if (!isRecord(saved) || typeof saved.id !== 'string' || !Array.isArray(saved.tracks)) {
          throw new EditError(`${shortPath(record)} does not describe a release.`, 500);
        }
        const release = saved as unknown as MusicRelease;
        if (data.releases.some((item) => item.id === release.id)) {
          throw new EditError(`There is a release with the id "${release.id}" on the page already, so this one cannot go back beside it.`, 409);
        }
        data.releases.push(release);
        await carryBack(filesOfRelease(release), folder, moved);
        return;
      }

      if (!isRecord(saved) || !isRecord(saved.track) || typeof saved.track.id !== 'string') {
        throw new EditError(`${shortPath(record)} does not describe a track.`, 500);
      }
      const track = saved.track as unknown as MusicTrack;
      const release = data.releases.find((item) => item.id === saved.release);
      if (!release) throw new EditError('The release this track was on is no longer on the page.', 409);
      if (release.tracks.some((item) => item.id === track.id)) {
        throw new EditError(`That release has a track with the id "${track.id}" already.`, 409);
      }
      const index = typeof saved.index === 'number' ? saved.index : release.tracks.length;
      release.tracks.splice(Math.max(0, Math.min(release.tracks.length, index)), 0, track);
      await carryBack(filesOfTrack(release, track), folder, moved);
    });
    await fs.rm(record, { force: true }).catch(() => undefined);
    await tidyRemoved(folder);
    return { data, revision };
  } catch (error) {
    await moveBack(moved);
    for (const item of moved) await pruneEmptyFolders(path.dirname(item.to));
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Changes
// ---------------------------------------------------------------------------

function patchRelease(release: MusicRelease, patch: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(patch)) {
    switch (key) {
      case 'title':
        release.title = text(value, 'Title', 140, true);
        break;
      case 'artist':
        release.artist = text(value, 'Artist', 200);
        break;
      case 'credits':
        release.credits = text(value, 'Credits', 400);
        break;
      case 'released':
        if (!isDate(value)) throw new EditError('The release date must be a real date.');
        release.released = value;
        break;
      case 'spotify':
      case 'appleMusic': {
        const link = value === null ? '' : text(value, 'A link', 600);
        if (!link) delete release[key];
        else if (isLink(link)) release[key] = link;
        else throw new EditError('A link must be the full address, starting with https://.');
        break;
      }
      case 'featured':
        if (typeof value !== 'boolean') throw new EditError('Highlighting a release is either on or off.');
        if (value) release.featured = true;
        else delete release.featured;
        break;
      default:
        throw new EditError(`A release has nothing called "${key}" to change.`);
    }
  }
}

/** Apply one change sent by the edit page. */
export async function applyOp(input: unknown): Promise<OpResult> {
  if (!isRecord(input) || typeof input.op !== 'string') throw new EditError('That is not a change the page can make.');

  switch (input.op) {
    case 'updateRelease': {
      if (!isRecord(input.patch)) throw new EditError('Nothing to change was sent.');
      const patch = input.patch;
      const { data, revision } = await mutate((data) => patchRelease(findRelease(data, input.id), patch));
      return { data, revision };
    }

    case 'updateTrack': {
      if (!isRecord(input.patch)) throw new EditError('Nothing to change was sent.');
      const patch = input.patch;
      const { data, revision } = await mutate((data) => {
        const { track } = findTrack(data, input.release, input.track);
        for (const [key, value] of Object.entries(patch)) {
          if (key !== 'title') throw new EditError(`A track has nothing called "${key}" to change.`);
          track.title = text(value, 'Track title', 140, true);
        }
      });
      return { data, revision };
    }

    case 'cut':
      return recut(input);

    case 'orderTracks': {
      const wanted = input.tracks;
      if (!Array.isArray(wanted) || !wanted.every((item) => typeof item === 'string')) {
        throw new EditError('The new order did not arrive as a list.');
      }
      const { data, revision } = await mutate((data) => {
        const release = findRelease(data, input.release);
        const byId = new Map(release.tracks.map((track) => [track.id, track]));
        if (wanted.length !== byId.size || new Set(wanted).size !== byId.size || !wanted.every((id) => byId.has(id))) {
          throw new EditError('The new order does not list the tracks this release has. Reload the page.', 409);
        }
        release.tracks = wanted.map((id) => byId.get(id)!);
      });
      return { data, revision };
    }

    case 'removeTrack':
      return remove((data) => findTrack(data, input.release, input.track));

    case 'removeRelease':
      return remove((data) => ({ release: findRelease(data, input.id) }));

    case 'restore':
      return restore(input.from);

    default:
      throw new EditError('That is not a change the page can make.');
  }
}
