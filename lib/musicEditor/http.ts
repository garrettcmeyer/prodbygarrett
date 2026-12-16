import { createReadStream, promises as fs } from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { fail, json, receiveUpload, refuse } from '../designEditor/http';
import { hasMediaTools } from '../designEditor/media';
import { EditError } from '../designEditor/store';
import { addUpload, applyOp, masterFile, masterInfo } from './ops';
import { currentRevision, readMusicData } from './store';

/**
 * The music edit page's requests. Like the designs edit page's, these run
 * only while the site is served from this computer in development: the route
 * files compile them away in a production build, so the deployed site has no
 * way to change anything, and no way to hand out a whole song.
 *
 * Who may ask is decided by the same check the designs page uses. See
 * `refuse` in lib/designEditor/http.ts.
 */

/** Marks a change as coming from the music edit page. */
const PAGE_HEADER = 'x-music-edit';
const PAGE = 'producer/edit';

/**
 * Reading is allowed by the same rule as on the designs page: only when the
 * site is reached by this computer's own name. One thing is added here,
 * because what can be read includes whole songs. A page on another site,
 * open in the same browser, could not see an answer, but it could ask for a
 * song and play it. A browser says where a request comes from, and only two
 * answers are let through: "same-origin", which is this site's own pages, and
 * "none", which is an address typed or opened directly. A program that is not
 * a browser says nothing, and is let through as before.
 */
function refuseRead(request: Request): Response | null {
  const refused = refuse(request, false);
  if (refused) return refused;
  const from = request.headers.get('sec-fetch-site');
  if (from !== null && from !== 'same-origin' && from !== 'none') {
    return json({ ok: false, error: 'This request came from another site.' }, 403);
  }
  return null;
}

/** The data as it is on disk, and whether songs can be measured and cut here. */
export async function handleRead(request: Request): Promise<Response> {
  const refused = refuseRead(request);
  if (refused) return refused;
  try {
    const revision = currentRevision();
    const [data, tools] = await Promise.all([readMusicData(), hasMediaTools()]);
    return json({ ok: true, data, tools, revision });
  } catch (error) {
    return fail(error, PAGE);
  }
}

/** One change: a new title, a different cut, a removal. */
export async function handleChange(request: Request): Promise<Response> {
  const refused = refuse(request, true, PAGE_HEADER);
  if (refused) return refused;
  try {
    const body = await request.text();
    if (body.length > 200_000) throw new EditError('That change is too large to be real.', 413);
    let op: unknown;
    try {
      op = JSON.parse(body);
    } catch {
      throw new EditError('That change could not be read.');
    }
    return json({ ok: true, ...(await applyOp(op)) });
  } catch (error) {
    return fail(error, PAGE);
  }
}

/** One uploaded file: a song or a cover. */
export async function handleUpload(request: Request): Promise<Response> {
  const refused = refuse(request, true, PAGE_HEADER);
  if (refused) return refused;
  try {
    return json({ ok: true, ...(await receiveUpload(request, addUpload)) });
  } catch (error) {
    return fail(error, PAGE);
  }
}

const SOUND_TYPES: Record<string, string> = {
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
};

/**
 * A whole song, for choosing its cut: either how loud it is over time, to
 * draw it (`part=levels`), or the sound itself, to listen to. The sound is
 * sent a range at a time, as a browser's player asks for it, so the player can
 * jump about in a long file without fetching all of it.
 */
export async function handleMaster(request: Request): Promise<Response> {
  const refused = refuseRead(request);
  if (refused) return refused;
  try {
    const query = new URL(request.url).searchParams;
    const release = query.get('release');
    const track = query.get('track');

    if (query.get('part') === 'levels') {
      return json({ ok: true, ...(await masterInfo(release, track)) });
    }

    const file = await masterFile(release, track);
    const { size } = await fs.stat(file);
    const headers: Record<string, string> = {
      'content-type': SOUND_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
      'accept-ranges': 'bytes',
      'cache-control': 'no-store',
    };

    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '');
    if (!range || (range[1] === '' && range[2] === '')) {
      const whole = Readable.toWeb(createReadStream(file)) as unknown as ReadableStream;
      return new Response(whole, { status: 200, headers: { ...headers, 'content-length': String(size) } });
    }

    // "bytes=500-" runs to the end; "bytes=-500" is the last 500.
    const start = range[1] === '' ? Math.max(0, size - Number(range[2])) : Number(range[1]);
    const end = range[1] === '' || range[2] === '' ? size - 1 : Math.min(size - 1, Number(range[2]));
    if (start > end || start >= size) {
      return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${size}` } });
    }
    const part = Readable.toWeb(createReadStream(file, { start, end })) as unknown as ReadableStream;
    return new Response(part, {
      status: 206,
      headers: {
        ...headers,
        'content-length': String(end - start + 1),
        'content-range': `bytes ${start}-${end}/${size}`,
      },
    });
  } catch (error) {
    return fail(error, PAGE);
  }
}
