import { Unreachable } from '@/components/designer/editor/client';
import type { MusicData } from '@/lib/musicSchema';
import type { MasterInfo, MusicOp, OpResult, UploadDetails, UploadResult } from '@/lib/musicEditor/types';

/** The music edit page's side of the conversation with app/producer/edit/api. */

const API = '/producer/edit/api';

/** Marks a request as coming from this page. See lib/musicEditor/http.ts. */
const PAGE_HEADER = 'x-music-edit';

export { Unreachable };

export interface Loaded {
  data: MusicData;
  /** Whether songs can be measured and cut on this computer. */
  tools: boolean;
  /** Goes up with every saved change. See lib/musicEditor/store.ts. */
  revision: number;
}

async function answer<T>(request: Promise<Response>): Promise<T> {
  let response: Response;
  try {
    response = await request;
  } catch (error) {
    // Stopping a request on purpose is not the site going away.
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new Unreachable();
  }
  let body: ({ ok?: boolean; error?: string } & Partial<T>) | null = null;
  try {
    body = await response.json();
  } catch {
    // Not JSON: fall through to the status.
  }
  if (!response.ok || !body?.ok) {
    throw new Error(body?.error ?? `The site on this computer answered ${response.status}.`);
  }
  return body as T;
}

export function loadData(): Promise<Loaded> {
  return answer<Loaded>(fetch(API, { cache: 'no-store' }));
}

export function sendChange(op: MusicOp): Promise<OpResult> {
  const body = JSON.stringify(op);
  return answer<OpResult>(
    fetch(API, {
      method: 'POST',
      headers: { [PAGE_HEADER]: '1', 'content-type': 'application/json' },
      body,
      // Lets a save that is under way finish if the page is left. Browsers
      // only allow this for small requests.
      keepalive: body.length < 50_000,
    })
  );
}

function masterQuery(release: string, track: string): string {
  return `release=${encodeURIComponent(release)}&track=${encodeURIComponent(track)}`;
}

/**
 * Where the whole song can be played from while its cut is chosen. `file` is
 * the song's file name, there so that a replaced file is never confused with
 * the one before it.
 */
export function masterSound(release: string, track: string, file: string): string {
  return `${API}/master?${masterQuery(release, track)}&file=${encodeURIComponent(file)}`;
}

/** How long the whole song is and how loud it is over time, for drawing it. */
export function loadMaster(release: string, track: string, signal?: AbortSignal): Promise<MasterInfo> {
  return answer<MasterInfo>(fetch(`${API}/master?${masterQuery(release, track)}&part=levels`, { cache: 'no-store', signal }));
}

export interface Upload {
  done: Promise<UploadResult>;
  stop: () => void;
}

/**
 * Send one file. `onProgress` gets the share that has left the browser, from 0
 * to 1; once it reaches 1 the file is being measured and cut.
 */
export function uploadFile(file: File, details: UploadDetails, onProgress: (sent: number) => void): Upload {
  const xhr = new XMLHttpRequest();
  const done = new Promise<UploadResult>((resolve, reject) => {
    xhr.open('POST', `${API}/upload?details=${encodeURIComponent(JSON.stringify(details))}`);
    xhr.setRequestHeader(PAGE_HEADER, '1');
    xhr.setRequestHeader('content-type', 'application/octet-stream');
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    xhr.upload.onload = () => onProgress(1);
    xhr.onerror = () => reject(new Unreachable());
    xhr.onabort = () => reject(new Error('Stopped.'));
    xhr.onload = () => {
      let body: ({ ok?: boolean; error?: string } & Partial<UploadResult>) | null = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        // Not JSON: fall through to the status.
      }
      if (xhr.status >= 200 && xhr.status < 300 && body?.ok) resolve(body as UploadResult);
      else reject(new Error(body?.error ?? `The site on this computer answered ${xhr.status}.`));
    };
    xhr.send(file);
  });
  return { done, stop: () => xhr.abort() };
}
