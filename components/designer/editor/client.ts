import type { DesignData } from '@/lib/designSchema';
import type { EditOp, OpResult, UploadDetails, UploadResult } from '@/lib/designEditor/types';

/** The edit page's side of the conversation with app/designer/edit/api. */

const API = '/designer/edit/api';

/** Marks a request as coming from this page. See lib/designEditor/http.ts. */
const PAGE_HEADER = 'x-designer-edit';

/** The request never got an answer: the site on this computer is not running, or is restarting. */
export class Unreachable extends Error {
  constructor() {
    super('The site running on this computer did not answer. Check that it is still running.');
    this.name = 'Unreachable';
  }
}

export interface Loaded {
  data: DesignData;
  /** Whether files can be measured and converted on this computer. */
  tools: boolean;
  /** Goes up with every saved change. See lib/designEditor/store.ts. */
  revision: number;
}

async function answer<T>(request: Promise<Response>): Promise<T> {
  let response: Response;
  try {
    response = await request;
  } catch {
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

export function sendChange(op: EditOp): Promise<OpResult> {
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

export interface Upload {
  done: Promise<UploadResult>;
  stop: () => void;
}

/**
 * Send one file. `onProgress` gets the share that has left the browser, from 0
 * to 1; once it reaches 1 the file is being measured and converted.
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
