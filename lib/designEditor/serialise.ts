/**
 * How lib/designData.json is written.
 *
 * The file is meant to stay readable and to diff well, so an object made only
 * of plain values (a piece, a cover, an archive entry) goes on a single line.
 * Changing one piece is then a one-line change, and a project reads as a short
 * block of facts followed by a list of pieces.
 *
 * Keys are also put in a fixed order, so the file looks the same whichever
 * way a value got there.
 */

const PROJECT_KEYS = [
  'id',
  'slug',
  'order',
  'title',
  'category',
  'client',
  'discipline',
  'capabilities',
  'year',
  'cover',
  'description',
  'pieces',
  'role',
  'tools',
];

const PIECE_KEYS = [
  'id',
  'type',
  'src',
  'poster',
  'preview',
  'previewStart',
  'hasAudio',
  'title',
  'width',
  'height',
  'tone',
  'capabilities',
  'discipline',
  'mat',
  'focus',
];

const COVER_KEYS = ['type', 'src', 'poster', 'fit'];

type Dict = Record<string, unknown>;

export function isDict(value: unknown): value is Dict {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The known keys first, in order; anything else after them; nothing undefined. */
export function ordered(value: Dict, keys: string[]): Dict {
  const out: Dict = {};
  for (const key of keys) {
    if (value[key] !== undefined) out[key] = value[key];
  }
  for (const key of Object.keys(value)) {
    if (!(key in out) && value[key] !== undefined) out[key] = value[key];
  }
  return out;
}

/** The data with every object in its fixed key order. */
export function tidyDesignData(data: { projects: unknown[]; archive: unknown[] }): Dict {
  return {
    projects: data.projects.map((project) => {
      if (!isDict(project)) return project;
      const next = ordered(project, PROJECT_KEYS);
      if (isDict(next.cover)) next.cover = ordered(next.cover, COVER_KEYS);
      if (Array.isArray(next.pieces)) {
        next.pieces = next.pieces.map((piece) => (isDict(piece) ? ordered(piece, PIECE_KEYS) : piece));
      }
      return next;
    }),
    archive: data.archive.map((entry) => {
      if (!isDict(entry)) return entry;
      // A square is the default, so it is not spelled out.
      const { shape, ...rest } = entry;
      return ordered(shape === undefined || shape === 'square' ? rest : { ...rest, shape }, ['id', 'shape']);
    }),
  };
}

function isPlain(value: unknown): boolean {
  return value === null || typeof value !== 'object';
}

function isPlainList(value: unknown): boolean {
  return Array.isArray(value) && value.every(isPlain);
}

/** An object whose values are plain, or short lists of plain values. */
function isFlat(value: unknown): boolean {
  return isDict(value) && Object.values(value).every((item) => isPlain(item) || isPlainList(item));
}

function inline(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(inline).join(', ')}]`;
  if (isDict(value)) {
    const parts = Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .map(([key, item]) => `${JSON.stringify(key)}: ${inline(item)}`);
    return parts.length > 0 ? `{ ${parts.join(', ')} }` : '{}';
  }
  return JSON.stringify(value);
}

/**
 * A value as JSON text, with anything made only of plain values kept on one
 * line. Shared with lib/musicEditor.
 */
export function block(value: unknown, indent: string): string {
  if (isPlain(value) || isPlainList(value) || isFlat(value)) return inline(value);

  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    return `[\n${value.map((item) => inner + block(item, inner)).join(',\n')}\n${indent}]`;
  }
  const entries = Object.entries(value as Dict).filter(([, item]) => item !== undefined);
  return `{\n${entries
    .map(([key, item]) => `${inner}${JSON.stringify(key)}: ${block(item, inner)}`)
    .join(',\n')}\n${indent}}`;
}

/** The text of lib/designData.json for this data. */
export function formatDesignData(data: { projects: unknown[]; archive: unknown[] }): string {
  return `${block(tidyDesignData(data), '')}\n`;
}
