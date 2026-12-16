import { createHash } from 'crypto';
import { createReadStream, promises as fs } from 'fs';
import path from 'path';
import { probe, run } from '../designEditor/media';
import { EditError } from '../designEditor/store';
import { encodeWave, WAVE_STEPS } from '../musicSchema';
import { FADE_OUT, SHORTEST_CUT } from './accepts';
import type { Levels } from './types';

/**
 * Measuring and cutting songs for the music edit page, using the ffmpeg
 * already installed on this computer. Nothing here is loaded by the deployed
 * site.
 */

const TEN_MINUTES = 10 * 60_000;

// ---------------------------------------------------------------------------
// Reading a song
// ---------------------------------------------------------------------------

export interface AudioInfo {
  /** Seconds. */
  duration: number;
  codec: string;
  sampleRate: number;
  channels: number;
  /** What the file says about itself, when it says anything. */
  title: string | null;
  artist: string | null;
}

interface ProbeStream {
  codec_type?: string;
  codec_name?: string;
  sample_rate?: string;
  channels?: number;
  duration?: string;
  tags?: Record<string, string>;
}

function tag(tags: Record<string, string> | undefined, name: string): string | null {
  if (!tags) return null;
  const key = Object.keys(tags).find((item) => item.toLowerCase() === name);
  const value = key ? tags[key].replace(/\s+/g, ' ').trim() : '';
  return value ? value.slice(0, 140) : null;
}

export async function probeAudio(file: string): Promise<AudioInfo> {
  const out = await run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]);
  const json = JSON.parse(out.toString('utf8')) as {
    streams?: ProbeStream[];
    format?: { duration?: string; tags?: Record<string, string> };
  };
  const audio = (json.streams ?? []).find((stream) => stream.codec_type === 'audio');
  if (!audio) throw new EditError('There is no sound in this file.', 422);

  const duration = Number(json.format?.duration ?? audio.duration ?? 0) || 0;
  if (duration <= 0) throw new EditError('This file does not say how long it is, so it cannot be cut.', 422);

  return {
    duration,
    codec: audio.codec_name ?? 'unknown',
    sampleRate: Number(audio.sample_rate) || 44100,
    channels: audio.channels ?? 2,
    title: tag(json.format?.tags, 'title') ?? tag(audio.tags, 'title'),
    artist: tag(json.format?.tags, 'artist') ?? tag(audio.tags, 'artist'),
  };
}

/** Slices to the second in a drawn song, and the most slices one is ever given. */
const SLICES_PER_SECOND = 20;
const MOST_SLICES = 14_000;

/**
 * How loud a song is over time. The song is played down to one quiet-quality
 * channel, which is all a drawing of it needs, and measured in short slices.
 */
export async function readLevels(file: string, duration: number): Promise<Levels> {
  // Kept under the runner's 32 MB limit however long the file is.
  const sampleRate = Math.max(1000, Math.min(8000, Math.floor(24_000_000 / (2 * Math.max(1, duration)))));
  const out = await run(
    'ffmpeg',
    [
      '-v', 'error', '-nostdin',
      '-i', file,
      '-map', '0:a:0', '-vn',
      '-ac', '1', '-ar', String(sampleRate),
      '-f', 's16le', '-c:a', 'pcm_s16le',
      'pipe:1',
    ],
    TEN_MINUTES
  );

  const samples = Math.floor(out.length / 2);
  if (samples === 0) throw new EditError('ffmpeg found no sound to read in this file.', 422);

  const seconds = samples / sampleRate;
  const rate = Math.min(SLICES_PER_SECOND, Math.max(1, Math.floor(MOST_SLICES / seconds)));
  const perSlice = sampleRate / rate;
  const count = Math.max(1, Math.ceil(samples / perSlice));

  const peak: number[] = new Array(count);
  const rms: number[] = new Array(count);
  for (let slice = 0; slice < count; slice++) {
    const from = Math.floor(slice * perSlice);
    const to = Math.min(samples, Math.max(from + 1, Math.floor((slice + 1) * perSlice)));
    let loudest = 0;
    let squares = 0;
    for (let at = from; at < to; at++) {
      const value = out.readInt16LE(at * 2) / 32768;
      const size = value < 0 ? -value : value;
      if (size > loudest) loudest = size;
      squares += value * value;
    }
    peak[slice] = Math.min(255, Math.round(loudest * 255));
    rms[slice] = Math.min(255, Math.round(Math.sqrt(squares / Math.max(1, to - from)) * 255));
  }
  return { rate, peak, rms };
}

// A song is measured once and remembered while the site keeps running, so
// moving a cut about does not read the whole file again each time. Kept where
// every route's copy of this module can find it.
const shared = globalThis as typeof globalThis & { __musicEditorLevels?: Map<string, Levels> };
const remembered = (shared.__musicEditorLevels ??= new Map<string, Levels>());

async function keyOf(file: string): Promise<string> {
  const stat = await fs.stat(file);
  return `${file}\n${stat.size}\n${stat.mtimeMs}`;
}

export async function rememberLevels(file: string, levels: Levels): Promise<void> {
  remembered.set(await keyOf(file), levels);
  // The oldest go first. A dozen songs is more than is ever open at once.
  while (remembered.size > 12) remembered.delete(remembered.keys().next().value as string);
}

/** The levels of a song that is already in place, measured the first time it is asked for. */
export async function levelsOf(file: string, duration: number): Promise<Levels> {
  const known = remembered.get(await keyOf(file));
  if (known) return known;
  const levels = await readLevels(file, duration);
  await rememberLevels(file, levels);
  return levels;
}

// ---------------------------------------------------------------------------
// Choosing and making a cut
// ---------------------------------------------------------------------------

export { SHORTEST_CUT };
/** How long a new song's cut is until it is moved. */
const STARTING_CUT = 30;

/**
 * Where a new song's cut starts out: the first thirty seconds that are about
 * as loud as the song gets, which is usually a chorus. It is only a place to
 * start from; the cut is meant to be moved by ear.
 */
export function startingCut(levels: Levels, length: number): { start: number; end: number } {
  const want = Math.min(STARTING_CUT, length);
  const width = Math.round(want * levels.rate);
  const count = levels.rms.length;
  if (length <= want || width >= count) return { start: 0, end: round2(length) };

  // Running totals of energy, so each window is one subtraction.
  const totals = new Float64Array(count + 1);
  for (let slice = 0; slice < count; slice++) totals[slice + 1] = totals[slice] + levels.rms[slice] ** 2;

  let best = 0;
  for (let from = 0; from + width <= count; from++) best = Math.max(best, totals[from + width] - totals[from]);

  let chosen = 0;
  for (let from = 0; from + width <= count; from++) {
    if (totals[from + width] - totals[from] >= best * 0.97) {
      chosen = from;
      break;
    }
  }
  const start = Math.min(Math.round((chosen / levels.rate) * 10) / 10, round2(length - want));
  return { start, end: round2(start + want) };
}

/** A cut as the page asked for it, held inside the song. Complains if it is not one. */
export function settleCut(start: unknown, end: unknown, length: number): { start: number; end: number } {
  if (typeof start !== 'number' || typeof end !== 'number' || !Number.isFinite(start) || !Number.isFinite(end)) {
    throw new EditError('The preview needs a start and an end, in seconds.');
  }
  const from = round2(Math.max(0, start));
  const to = round2(Math.min(length, end));
  if (to - from < SHORTEST_CUT) throw new EditError('The preview needs to be at least a second long.');
  return { start: from, end: to };
}

/** The cut starts clean, and fades out after its end. See FADE_OUT in accepts.ts. */
const FADE_IN = 0.01;

/** How much of the song after the cut's end is used for fading out. */
export function tailOf(end: number, length: number): number {
  const tail = Math.min(FADE_OUT, length - end);
  return tail >= 0.05 ? tail : 0;
}

let encoder: Promise<string> | null = null;

/** Apple's AAC encoder where this ffmpeg has it, which sounds better at the same size. */
function aacEncoder(): Promise<string> {
  encoder ??= run('ffmpeg', ['-hide_banner', '-v', 'error', '-encoders']).then(
    (out) => (/\baac_at\b/.test(out.toString('utf8')) ? 'aac_at' : 'aac'),
    () => 'aac'
  );
  return encoder;
}

/**
 * Write the part of a song that gets published: AAC in an M4A, which every
 * browser plays, at 160 kbps. Returns how long it came out, in seconds.
 */
export async function writeCut(
  song: string,
  output: string,
  info: AudioInfo,
  start: number,
  end: number
): Promise<number> {
  const tail = tailOf(end, info.duration);
  const total = end - start + tail;
  const filters = [`afade=t=in:st=0:d=${FADE_IN}`];
  if (tail > 0) filters.push(`afade=t=out:st=${(total - tail).toFixed(3)}:d=${tail.toFixed(3)}`);

  await run(
    'ffmpeg',
    [
      '-v', 'error', '-nostdin', '-y',
      '-ss', start.toFixed(3),
      '-t', total.toFixed(3),
      '-i', song,
      '-map', '0:a:0', '-vn',
      // Nothing the file says about itself is carried over.
      '-map_metadata', '-1',
      '-af', filters.join(','),
      ...(info.channels > 2 ? ['-ac', '2'] : []),
      ...(info.sampleRate > 48000 ? ['-ar', '48000'] : []),
      '-c:a', await aacEncoder(),
      '-b:a', '160k',
      '-movflags', '+faststart',
      output,
    ],
    TEN_MINUTES
  );
  return round2(total);
}

/**
 * The shape of a cut for the page to draw: its level over time in a fixed
 * number of steps, with the loudest step at the top of the scale.
 */
export function waveOf(levels: Levels, start: number, end: number): string {
  const span = Math.max(0.001, end - start);
  const steps: number[] = [];
  for (let step = 0; step < WAVE_STEPS; step++) {
    const from = Math.floor((start + (step * span) / WAVE_STEPS) * levels.rate);
    const to = Math.max(from + 1, Math.ceil((start + ((step + 1) * span) / WAVE_STEPS) * levels.rate));
    let squares = 0;
    let counted = 0;
    for (let slice = from; slice < to && slice < levels.rms.length; slice++) {
      squares += levels.rms[slice] ** 2;
      counted += 1;
    }
    steps.push(counted > 0 ? Math.sqrt(squares / counted) : 0);
  }
  const top = Math.max(1, ...steps);
  return encodeWave(steps.map((value) => value / top));
}

// ---------------------------------------------------------------------------
// Covers
// ---------------------------------------------------------------------------

/** The longest side a published cover is given. The full-size original is kept apart. */
const COVER_SIDE = 1600;

/** Pixel formats that can carry see-through areas. A JPEG would turn those black. */
const SEE_THROUGH = /^(rgba|bgra|argb|abgr|ya|gbrap|yuva|pal8)/;

/**
 * Write the copy of a cover that the page shows, into `folder`. Returns the
 * file and how the picture changed, if it did.
 */
export async function writeCover(input: string, folder: string): Promise<{ file: string; note: string | null }> {
  const info = await probe(input);
  const ext = SEE_THROUGH.test(info.pixelFormat) ? '.png' : '.jpg';
  const file = path.join(folder, `cover${ext}`);
  await run('ffmpeg', [
    '-v', 'error', '-nostdin', '-y',
    '-i', input,
    '-frames:v', '1',
    '-vf',
    `scale=w='min(${COVER_SIDE},iw)':h='min(${COVER_SIDE},ih)':force_original_aspect_ratio=decrease:flags=lanczos`,
    ...(ext === '.jpg' ? ['-q:v', '3'] : []),
    '-update', '1',
    file,
  ]);
  const longest = Math.max(info.width, info.height);
  return {
    file,
    note:
      longest > COVER_SIDE
        ? `The page shows a ${COVER_SIDE} pixel copy of the cover. The ${info.width} x ${info.height} original is kept with the song.`
        : null,
  };
}

// ---------------------------------------------------------------------------

/** A short fingerprint of a file's contents, for a name that changes when the file does. */
export function fingerprint(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha1');
    createReadStream(file)
      .on('data', (chunk) => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex').slice(0, 8)));
  });
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}
