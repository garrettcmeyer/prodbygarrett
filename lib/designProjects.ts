import raw from './designData.json';
import type { ArchiveEntry } from './designArchive';
import { checkDesignData, type DesignData } from './designSchema';

/**
 * The design work shown on /designer.
 *
 * The work itself (every project, every piece, and the order of the archive)
 * is in designData.json. The edit page at /designer/edit writes that file when
 * the site runs on this computer; it can also be edited by hand. This module
 * gives the data its types and the views of it the page needs.
 */

export type ProjectCategory = 'freelance' | 'liatrio' | 'campus';

/**
 * What a piece of work demonstrates. These drive the archive filters on
 * /designer, so they describe capability rather than file type.
 */
export type Capability = 'branding' | 'campaigns' | 'motion' | 'covers';

export interface Cover {
  type: 'image' | 'video';
  src: string;
  poster?: string;
  fit?: 'cover' | 'contain';
}

interface PieceBase {
  /** Unique across the whole portfolio. Used in the archive sequence. */
  id: string;
  /** Short name of the piece. Also used as its alt text. */
  title: string;
  /** Intrinsic pixel size of the file. */
  width: number;
  height: number;
  /** A colour from the piece, shown while it loads. */
  tone: string;
  /** Set when a piece shows something different from its project. */
  capabilities?: Capability[];
  discipline?: string;
  /**
   * Show the whole piece on a mat of this colour instead of cropping it to
   * fill its tile. For work that reads as an object, such as a business card.
   */
  mat?: string;
  /** CSS object-position used when the piece is cropped to fill a tile. */
  focus?: string;
}

export interface ImagePiece extends PieceBase {
  type: 'image';
  src: string;
}

export interface VideoPiece extends PieceBase {
  type: 'video';
  /** Full-quality file, played in the project view. */
  src: string;
  poster: string;
  /** Small muted loop for archive tiles. Falls back to `src`. */
  preview?: string;
  /**
   * Seconds into the loop at which an archive tile starts playing. For a piece
   * whose opening moments say little at thumbnail size. The loop still runs
   * through the whole file.
   */
  previewStart?: number;
  hasAudio?: boolean;
}

export type DesignPiece = ImagePiece | VideoPiece;

export interface DesignProject {
  id: string;
  /** The same as `id` in every project so far. Nothing reads it. */
  slug?: string;
  /** Breaks ties when related work is ranked: lower comes first. */
  order?: number;
  title: string;
  /** Left over from the old page. Nothing reads it. */
  category?: ProjectCategory;
  /** Who the work was for, as shown on tile labels. */
  client: string;
  /** The kind of work, as shown on tile labels. */
  discipline: string;
  capabilities: Capability[];
  year?: number;
  cover: Cover;
  description: string;
  /** The individual pieces, in the order the project presents them. */
  pieces: DesignPiece[];
  role?: string;
  tools?: string[];
}

// JSON carries no types, so the file is checked here instead. This runs when
// a page is rendered on the server, which includes the build: data that could
// not be shown stops the build rather than reaching the site.
const data = raw as unknown as DesignData;

if (typeof window === 'undefined') {
  const problems = checkDesignData(data);
  if (problems.length > 0) {
    throw new Error(`lib/designData.json cannot be shown:\n- ${problems.join('\n- ')}`);
  }
}

export const designProjects: DesignProject[] = data.projects;

/**
 * The archive in reading order, with the tile shape of each piece. A piece
 * missing from this list is added to the end as a square, so new work shows up
 * even before anyone has placed it.
 */
export const archiveSequence: ArchiveEntry[] = data.archive;

// ---------------------------------------------------------------------------
// Derived views of the data
// ---------------------------------------------------------------------------

/** A piece together with everything a tile or the project view needs to label it. */
export interface PortfolioPiece {
  piece: DesignPiece;
  project: DesignProject;
  /** Position within its project, from 0. */
  index: number;
  client: string;
  discipline: string;
  capabilities: Capability[];
}

export const portfolioPieces: PortfolioPiece[] = designProjects.flatMap((project) =>
  project.pieces.map((piece, index) => ({
    piece,
    project,
    index,
    client: project.client,
    discipline: piece.discipline ?? project.discipline,
    capabilities: piece.capabilities ?? project.capabilities,
  }))
);

const piecesById = new Map(portfolioPieces.map((entry) => [entry.piece.id, entry]));

export function getPortfolioPiece(id: string): PortfolioPiece | undefined {
  return piecesById.get(id);
}

export function getDesignProject(id: string): DesignProject | undefined {
  return designProjects.find((project) => project.id === id);
}

/** Earliest and latest project year, for the "Selected work" label. */
export const portfolioYears: { from: number; to: number } = (() => {
  const years = designProjects
    .map((project) => project.year)
    .filter((year): year is number => typeof year === 'number');
  return { from: Math.min(...years), to: Math.max(...years) };
})();
