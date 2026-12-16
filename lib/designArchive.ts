import type { TileShape } from './archiveLayout';
import type { Capability } from './designProjects';

/**
 * Curation for the /designer archive: the filters, where the feature sits, and
 * what the Santa Cruz Medicinals feature is made of.
 *
 * The order of the tiles and their shapes are data, not code: they are the
 * "archive" list in designData.json, which the edit page rewrites when tiles
 * are dragged. Nothing in this module reads that file, so the edit page can
 * import from here without being reloaded every time it saves.
 */

export interface ArchiveEntry {
  /** The id of a piece in designData.json */
  id: string;
  /** Tile shape. Defaults to `square`. */
  shape?: TileShape;
}

export type ArchiveFilter = 'all' | Capability;

export interface ArchiveFilterOption {
  value: ArchiveFilter;
  label: string;
  /**
   * Cap on columns for this view. A filter with only a handful of pieces looks
   * lost on a six-column grid, so it gets fewer, larger tiles instead.
   */
  maxCols?: number;
  /** Columns on a phone, for a view whose tiles would be too small at two. */
  phoneCols?: number;
  /** Give every tile in this view the same shape. */
  uniform?: TileShape;
}

export const archiveFilters: ArchiveFilterOption[] = [
  { value: 'all', label: 'All' },
  { value: 'branding', label: 'Branding' },
  { value: 'campaigns', label: 'Campaigns' },
  { value: 'motion', label: 'Motion', maxCols: 2, phoneCols: 1, uniform: 'square' },
  { value: 'covers', label: 'Album covers', maxCols: 3 },
];

/**
 * How many rows of tiles sit above the feature wherever it is shown, a row
 * being one square tall. The layout engine puts the feature exactly there at
 * every column count when the tiles allow, and otherwise as near as it can.
 * Zero puts it above every tile.
 */
export const featureRows = 2;

export interface ArchiveFeature {
  id: string;
  /** Shown with these filters. Its pieces are kept out of the archive grid. */
  filters: ArchiveFilter[];
  /** Project opened by the "view all" link. */
  projectId: string;
  client: string;
  title: string;
  /** The opening image. */
  hero: string;
  /** The six frames shown beside it, in reading order. */
  frames: [string, string, string, string, string, string];
}

/**
 * The flagship feature that interrupts the archive.
 *
 * It is built only from what is in the repo today: one campaign, seven stills.
 * There is no motion piece and no second campaign yet, so there is no hero
 * video, no wide animated asset and no chapters.
 */
export const santaCruzFeature: ArchiveFeature = {
  id: 'santa-cruz-medicinals',
  filters: ['all', 'campaigns'],
  projectId: 'santacruz-christmas',
  client: 'Santa Cruz Medicinals',
  title: 'Campaign Design & Creative Direction',
  hero: 'scm-christmas-01',
  frames: [
    'scm-christmas-02',
    'scm-christmas-03',
    'scm-christmas-04',
    'scm-christmas-05',
    'scm-christmas-06',
    'scm-christmas-07',
  ],
};

/** Every piece id the feature shows. */
export const featurePieceIds: string[] = [santaCruzFeature.hero, ...santaCruzFeature.frames];
