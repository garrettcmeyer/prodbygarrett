import type { TileShape } from '@/lib/archiveLayout';
import { featurePieceIds, type ArchiveEntry } from '@/lib/designArchive';
import type { Capability, DesignPiece, DesignProject } from '@/lib/designProjects';
import type { DesignData } from '@/lib/designSchema';
import type { PiecePatch, ProjectPatch } from '@/lib/designEditor/types';

/**
 * The edit page's view of the data, and the changes it makes to its own copy
 * before the saved file catches up. Nothing here reads lib/designData.json
 * directly: the page is handed the data by the route and keeps it in state.
 */

export interface Located {
  piece: DesignPiece;
  project: DesignProject;
}

export interface Tile {
  id: string;
  shape: TileShape;
}

const featured = new Set(featurePieceIds);

export function isFeatured(id: string): boolean {
  return featured.has(id);
}

export function locate(data: DesignData): Map<string, Located> {
  const map = new Map<string, Located>();
  for (const project of data.projects) {
    for (const piece of project.pieces) map.set(piece.id, { piece, project });
  }
  return map;
}

/**
 * The archive as the page lays it out: the placed pieces in order, then any
 * piece nobody has placed yet, without the pieces the feature shows. This is
 * the same rule components/designer/ArchiveGrid.tsx follows.
 */
export function archiveOf(data: DesignData): Tile[] {
  const pieces = locate(data);
  const seen = new Set<string>();
  const out: Tile[] = [];
  const add = (id: string, shape: TileShape) => {
    if (!pieces.has(id) || featured.has(id) || seen.has(id)) return;
    seen.add(id);
    out.push({ id, shape });
  };
  data.archive.forEach((entry) => add(entry.id, entry.shape ?? 'square'));
  pieces.forEach((_, id) => add(id, 'square'));
  return out;
}

export function capabilitiesOf({ piece, project }: Located): Capability[] {
  return piece.capabilities ?? project.capabilities;
}

/** Put `id` just before or just after `targetId`. */
export function moveBeside(tiles: Tile[], id: string, targetId: string, side: 'before' | 'after'): Tile[] {
  const moving = tiles.find((tile) => tile.id === id);
  if (!moving || id === targetId) return tiles;
  const rest = tiles.filter((tile) => tile.id !== id);
  const at = rest.findIndex((tile) => tile.id === targetId);
  if (at === -1) return tiles;
  rest.splice(side === 'before' ? at : at + 1, 0, moving);
  return rest;
}

export type Step = 'start' | 'earlier' | 'later' | 'end';

export function moveBy(tiles: Tile[], id: string, step: Step): Tile[] {
  const from = tiles.findIndex((tile) => tile.id === id);
  if (from === -1) return tiles;
  const to =
    step === 'start'
      ? 0
      : step === 'end'
        ? tiles.length - 1
        : Math.max(0, Math.min(tiles.length - 1, from + (step === 'earlier' ? -1 : 1)));
  if (to === from) return tiles;
  const next = [...tiles];
  const [moving] = next.splice(from, 1);
  next.splice(to, 0, moving);
  return next;
}

export function reshape(tiles: Tile[], id: string, shape: TileShape): Tile[] {
  return tiles.map((tile) => (tile.id === id ? { ...tile, shape } : tile));
}

export function sameOrder(a: ArchiveEntry[], b: ArchiveEntry[]): boolean {
  return (
    a.length === b.length &&
    a.every((entry, index) => entry.id === b[index].id && (entry.shape ?? 'square') === (b[index].shape ?? 'square'))
  );
}

/** A copy of `value` with the patch laid over it; `null` removes a key. */
function patched<T extends object>(value: T, patch: object): T {
  const next = { ...value } as Record<string, unknown>;
  for (const [key, item] of Object.entries(patch)) {
    if (item === null || item === undefined) delete next[key];
    else next[key] = item;
  }
  return next as T;
}

export function withPiecePatch(data: DesignData, id: string, patch: PiecePatch): DesignData {
  return {
    ...data,
    projects: data.projects.map((project) =>
      project.pieces.some((piece) => piece.id === id)
        ? { ...project, pieces: project.pieces.map((piece) => (piece.id === id ? patched(piece, patch) : piece)) }
        : project
    ),
  };
}

export function withProjectPatch(data: DesignData, id: string, patch: ProjectPatch): DesignData {
  return {
    ...data,
    projects: data.projects.map((project) => (project.id === id ? patched(project, patch) : project)),
  };
}

/** The still image that stands for a piece: itself, or a video's poster. */
export function stillOf(piece: DesignPiece): string {
  return piece.type === 'video' ? piece.poster : piece.src;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} KB`;
  if (bytes < 1_000_000_000) return `${(bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0)} MB`;
  return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
}

export function messageOf(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'Something went wrong.';
}
