import { createWriteStream, promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import type { ReadableStream as NodeReadableStream } from 'stream/web';
import { hasMediaTools } from './media';
import { addUpload, applyOp } from './ops';
import { isLocalHost } from './local';
import { currentRevision, EditError, readDesignData } from './store';

/**
 * The edit page's requests. These run only while the site is served from this
 * computer in development: the route files compile them away in a production
 * build, so the deployed site has no way to change anything.
 */

/** Largest file the page will take. Well past anything that belongs in the repository. */
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024;

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

const notFound = () => new Response('Not found', { status: 404 });

/** The answer to a request that went wrong. `page` names the edit page in the server's log. */
export function fail(error: unknown, page = 'designer/edit'): Response {
  if (error instanceof EditError) return json({ ok: false, error: error.message }, error.status);
  console.error(`[${page}]`, error);
  return json({ ok: false, error: `Something went wrong on this computer. ${(error as Error)?.message ?? ''}`.trim() }, 500);
}

/**
 * Who may talk to these routes: only a page served from this computer.
 *
 * - The address must be this computer's own name. A page reached through any
 *   other name, including this machine's network address, gets a 404.
 * - A change must also carry the page's own header and come from the same
 *   origin, which a form or script on some other website cannot arrange.
 *
 * This does not stop someone on the same network who deliberately forges the
 * address, so it is not a substitute for running the dev server on a network
 * you trust.
 *
 * The music edit page goes through the same check, with a header of its own.
 */
export function refuse(request: Request, change: boolean, header = 'x-designer-edit'): Response | null {
  const host = (request.headers.get('host') ?? '').toLowerCase();
  if (!isLocalHost(host)) return notFound();
  if (!change) return null;

  if (request.headers.get(header) !== '1') {
    return json({ ok: false, error: 'This request did not come from the edit page.' }, 403);
  }
  const origin = request.headers.get('origin');
  if (origin) {
    let originHost = '';
    try {
      originHost = new URL(origin).host.toLowerCase();
    } catch {
      // Left empty, which never matches.
    }
    if (originHost !== host) return json({ ok: false, error: 'This request came from another site.' }, 403);
  }
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin') {
    return json({ ok: false, error: 'This request came from another site.' }, 403);
  }
  return null;
}

/** The data as it is on disk, and whether files can be measured and converted here. */
export async function handleRead(request: Request): Promise<Response> {
  const refused = refuse(request, false);
  if (refused) return refused;
  try {
    const revision = currentRevision();
    const [data, tools] = await Promise.all([readDesignData(), hasMediaTools()]);
    return json({ ok: true, data, tools, revision });
  } catch (error) {
    return fail(error);
  }
}

/** One change: a rename, a new order, a removal. */
export async function handleChange(request: Request): Promise<Response> {
  const refused = refuse(request, true);
  if (refused) return refused;
  try {
    const body = await request.text();
    if (body.length > 2_000_000) throw new EditError('That change is too large to be real.', 413);
    let op: unknown;
    try {
      op = JSON.parse(body);
    } catch {
      throw new EditError('That change could not be read.');
    }
    return json({ ok: true, ...(await applyOp(op)) });
  } catch (error) {
    return fail(error);
  }
}

/**
 * Take one uploaded file and hand it to `use`. The file is the body of the
 * request, streamed straight to a temporary folder, and its details ride in
 * the address. The folder is gone again by the time this settles.
 */
export async function receiveUpload<T>(
  request: Request,
  use: (tempFile: string, details: unknown) => Promise<T>
): Promise<T> {
  let folder: string | null = null;
  try {
    let details: unknown;
    try {
      details = JSON.parse(new URL(request.url).searchParams.get('details') ?? '');
    } catch {
      throw new EditError('The upload came without its details.');
    }
    const name = typeof (details as { name?: unknown })?.name === 'string' ? (details as { name: string }).name : '';
    if (!request.body) throw new EditError('The upload was empty.');
    if (Number(request.headers.get('content-length') ?? 0) > MAX_UPLOAD_BYTES) {
      throw new EditError('That file is over 2 GB, which is more than the site can carry.', 413);
    }

    folder = await fs.mkdtemp(path.join(os.tmpdir(), 'designer-edit-'));
    // Only the ending is kept from the name; ffmpeg reads the type from it.
    const tempFile = path.join(folder, `upload${path.extname(name).toLowerCase().replace(/[^.a-z0-9]/g, '')}`);

    let received = 0;
    const source = Readable.fromWeb(request.body as unknown as NodeReadableStream<Uint8Array>);
    source.on('data', (chunk: Buffer) => {
      received += chunk.length;
      if (received > MAX_UPLOAD_BYTES) source.destroy(new EditError('That file is over 2 GB.', 413));
    });
    await pipeline(source, createWriteStream(tempFile));
    if (received === 0) throw new EditError('The upload was empty.');

    return await use(tempFile, details);
  } finally {
    if (folder) await fs.rm(folder, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** One uploaded file, added to the designs. */
export async function handleUpload(request: Request): Promise<Response> {
  const refused = refuse(request, true);
  if (refused) return refused;
  try {
    return json({ ok: true, ...(await receiveUpload(request, addUpload)) });
  } catch (error) {
    return fail(error);
  }
}
