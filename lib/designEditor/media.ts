import { execFile } from 'child_process';
import { constants, promises as fs } from 'fs';
import path from 'path';
import { EditError } from './store';

export { IMAGE_TYPES, kindOf, VIDEO_TYPES } from './accepts';

/**
 * Measuring and converting media for the edit page, using the ffmpeg already
 * installed on this computer. Nothing here is loaded by the deployed site.
 *
 * Every command is run with an argument list, never through a shell, so a file
 * name can never be read as part of a command.
 */

type Tool = 'ffmpeg' | 'ffprobe';

const found: Partial<Record<Tool, string>> = {};

/** Where a tool lives. The dev server does not always inherit the shell's PATH. */
async function locate(tool: Tool): Promise<string | null> {
  const known = found[tool];
  if (known) return known;

  const override = process.env[`${tool.toUpperCase()}_PATH`];
  const folders = [
    ...(process.env.PATH ?? '').split(path.delimiter),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
  ];
  const candidates = [override, ...folders.filter(Boolean).map((folder) => path.join(folder, tool))];

  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      await fs.access(candidate, constants.X_OK);
      found[tool] = candidate;
      return candidate;
    } catch {
      // Not here. Try the next place.
    }
  }
  return null;
}

export async function hasMediaTools(): Promise<boolean> {
  return (await locate('ffmpeg')) !== null && (await locate('ffprobe')) !== null;
}

const MISSING =
  'ffmpeg is needed to measure and convert files, and it was not found on this computer. Install it with "brew install ffmpeg", then try again.';

/** Run one of the tools and hand back what it printed. Shared with lib/musicEditor. */
export function run(tool: Tool, args: string[], timeoutMs = 60_000): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    locate(tool).then((bin) => {
      if (!bin) {
        reject(new EditError(MISSING, 500));
        return;
      }
      execFile(
        bin,
        args,
        { encoding: 'buffer', maxBuffer: 32 * 1024 * 1024, timeout: timeoutMs },
        (error, stdout, stderr) => {
          if (!error) {
            resolve(stdout);
            return;
          }
          if (error.killed) {
            // Stopped by the time limit below, not by anything wrong in the file.
            const limit = timeoutMs >= 120_000 ? `${Math.round(timeoutMs / 60_000)} minutes` : `${Math.round(timeoutMs / 1000)} seconds`;
            reject(
              new EditError(
                `This file took longer than ${limit} to read or convert, so it was stopped. A shorter or smaller export will go through.`,
                422
              )
            );
            return;
          }
          const lines = stderr.toString('utf8').trim().split('\n');
          const detail = lines[lines.length - 1] || error.message;
          reject(new EditError(`${tool} could not read or convert this file. ${detail}`, 422));
        }
      );
    }, reject);
  });
}

export interface MediaInfo {
  /** As drawn: already turned if the file carries a rotation. */
  width: number;
  height: number;
  /** Seconds. Meaningless for a still image. */
  duration: number;
  videoCodec: string;
  pixelFormat: string;
  audioCodec: string | null;
  /** Bits per second for the whole file, when the file says. */
  bitRate: number | null;
}

interface ProbeStream {
  codec_type?: string;
  codec_name?: string;
  pix_fmt?: string;
  width?: number;
  height?: number;
  duration?: string;
  tags?: { rotate?: string };
  disposition?: { attached_pic?: number };
  side_data_list?: Array<{ rotation?: number }>;
}

export async function probe(file: string): Promise<MediaInfo> {
  const out = await run('ffprobe', [
    '-v', 'error',
    '-print_format', 'json',
    '-show_format',
    '-show_streams',
    file,
  ]);

  const json = JSON.parse(out.toString('utf8')) as {
    streams?: ProbeStream[];
    format?: { duration?: string; bit_rate?: string };
  };
  const streams = json.streams ?? [];
  const video = streams.find(
    (stream) => stream.codec_type === 'video' && stream.disposition?.attached_pic !== 1
  );
  if (!video || !video.width || !video.height) {
    throw new EditError('There is no picture in this file.', 422);
  }

  const turn =
    video.side_data_list?.find((item) => typeof item.rotation === 'number')?.rotation ??
    Number(video.tags?.rotate ?? 0);
  const sideways = Math.abs(Math.round(turn)) % 180 === 90;
  const audio = streams.find((stream) => stream.codec_type === 'audio');
  const bitRate = Number(json.format?.bit_rate);

  return {
    width: sideways ? video.height : video.width,
    height: sideways ? video.width : video.height,
    duration: Number(json.format?.duration ?? video.duration ?? 0) || 0,
    videoCodec: video.codec_name ?? 'unknown',
    pixelFormat: video.pix_fmt ?? 'unknown',
    audioCodec: audio?.codec_name ?? null,
    bitRate: Number.isFinite(bitRate) && bitRate > 0 ? bitRate : null,
  };
}

/**
 * The average colour of an image, as it looks on a white page. It is shown
 * while the piece loads, and it stays visible behind a piece with see-through
 * areas, which is why transparency is counted as white rather than ignored.
 */
export async function averageColour(file: string): Promise<string> {
  const out = await run('ffmpeg', [
    '-v', 'error',
    '-nostdin',
    '-i', file,
    '-frames:v', '1',
    '-vf', 'format=rgba,premultiply=inplace=1,scale=1:1:flags=area',
    '-f', 'rawvideo',
    '-pix_fmt', 'rgba',
    'pipe:1',
  ]);
  if (out.length < 4) throw new EditError('ffmpeg could not read the colours of this file.', 422);

  const alpha = out[3] / 255;
  const channel = (value: number) =>
    Math.max(0, Math.min(255, Math.round(value + (1 - alpha) * 255)))
      .toString(16)
      .padStart(2, '0');
  return `#${channel(out[0])}${channel(out[1])}${channel(out[2])}`;
}

/** Scale so the longer side is at most `limit`, keeping both sides even. */
function capLongSide(limit: number): string {
  return `scale='if(gt(iw,ih),trunc(min(${limit},iw)/2)*2,-2)':'if(gt(iw,ih),-2,trunc(min(${limit},ih)/2)*2)'`;
}

/** Scale so the shorter side is at most `limit`, keeping both sides even. */
function capShortSide(limit: number): string {
  return `scale='if(gt(iw,ih),-2,trunc(min(${limit},iw)/2)*2)':'if(gt(iw,ih),trunc(min(${limit},ih)/2)*2,-2)'`;
}

const TEN_MINUTES = 10 * 60_000;

export interface WebVideo {
  /** True when the picture was encoded again rather than copied. */
  converted: boolean;
  /** What happened, in words for the person who uploaded it. */
  note: string | null;
}

/**
 * Write a copy of a video that every browser can play and stream: H.264 in an
 * MP4 with its index at the front. A file that is already that is copied
 * without touching the picture; anything else is encoded again, and anything
 * larger than 1920 px is brought down to it on the way.
 */
export async function writeWebVideo(input: string, output: string, info: MediaInfo): Promise<WebVideo> {
  const playable =
    info.videoCodec === 'h264' && (info.pixelFormat === 'yuv420p' || info.pixelFormat === 'yuvj420p');
  const audible = info.audioCodec === null || info.audioCodec === 'aac' || info.audioCodec === 'mp3';
  const longSide = Math.max(info.width, info.height);
  const heavy = info.bitRate !== null && info.bitRate > 16_000_000;

  if (playable && audible && longSide <= 2560 && !heavy) {
    await run(
      'ffmpeg',
      [
        '-v', 'error', '-nostdin', '-y',
        '-i', input,
        '-map', '0:v:0', '-map', '0:a:0?',
        '-c', 'copy',
        '-movflags', '+faststart',
        output,
      ],
      TEN_MINUTES
    );
    return { converted: false, note: null };
  }

  await run(
    'ffmpeg',
    [
      '-v', 'error', '-nostdin', '-y',
      '-i', input,
      '-map', '0:v:0', '-map', '0:a:0?',
      '-vf', `${capLongSide(1920)},format=yuv420p`,
      '-fpsmax', '60',
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '20',
      '-c:a', 'aac', '-b:a', '160k', '-ac', '2',
      '-movflags', '+faststart',
      output,
    ],
    TEN_MINUTES
  );

  const reasons: string[] = [];
  if (!playable) reasons.push(`it was ${info.videoCodec}, which browsers do not all play`);
  if (longSide > 1920) reasons.push(`it was ${info.width} x ${info.height}`);
  else if (heavy) reasons.push('it was a very heavy file');
  if (playable && !audible) reasons.push(`its sound was ${info.audioCodec}`);
  return {
    converted: true,
    note: `Converted to an H.264 MP4${reasons.length > 0 ? ` because ${reasons.join(' and ')}` : ''}.`,
  };
}

/** A still from early in the video, chosen to avoid a black or empty frame. */
export async function writePoster(video: string, output: string, info: MediaInfo): Promise<void> {
  const from = Math.min(info.duration * 0.15, 4);
  await run(
    'ffmpeg',
    [
      '-v', 'error', '-nostdin', '-y',
      '-ss', from.toFixed(2),
      '-i', video,
      '-vf', `thumbnail=n=45,${capLongSide(1920)}`,
      '-frames:v', '1',
      '-update', '1',
      '-q:v', '3',
      output,
    ],
    TEN_MINUTES
  );
}

/** Longest preview loop, in seconds. */
export const PREVIEW_SECONDS = 30;

/** The small silent loop an archive tile plays. */
export async function writePreview(video: string, output: string): Promise<void> {
  await run(
    'ffmpeg',
    [
      '-v', 'error', '-nostdin', '-y',
      '-i', video,
      '-t', String(PREVIEW_SECONDS),
      '-an',
      '-vf', `${capShortSide(720)},format=yuv420p`,
      '-fpsmax', '30',
      '-c:v', 'libx264', '-preset', 'slow', '-crf', '30',
      '-movflags', '+faststart',
      output,
    ],
    TEN_MINUTES
  );
}
