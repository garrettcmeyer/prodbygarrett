/**
 * The kinds of file the edit page takes. Plain values, so the page can refuse
 * a file before sending it and the server can check again when it arrives.
 */

export const IMAGE_TYPES = ['.png', '.jpg', '.jpeg', '.webp', '.gif'];
export const VIDEO_TYPES = ['.mp4', '.mov', '.m4v', '.webm'];

/** The ending of a file name, lower case and with its dot, or '' if it has none. */
export function endingOf(fileName: string): string {
  const base = fileName.slice(Math.max(fileName.lastIndexOf('/'), fileName.lastIndexOf('\\')) + 1);
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot).toLowerCase() : '';
}

export function kindOf(fileName: string): 'image' | 'video' | null {
  const ext = endingOf(fileName);
  if (IMAGE_TYPES.includes(ext)) return 'image';
  if (VIDEO_TYPES.includes(ext)) return 'video';
  return null;
}

/** "PNG, JPG, …", for telling someone what to export as. */
export const ACCEPTED_NAMES = [...IMAGE_TYPES, ...VIDEO_TYPES]
  .map((ext) => ext.slice(1).toUpperCase())
  .join(', ');
