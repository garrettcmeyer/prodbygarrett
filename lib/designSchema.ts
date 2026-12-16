import type { TileShape } from './archiveLayout';
import type { ArchiveEntry } from './designArchive';
import type { Capability, DesignProject } from './designProjects';

/**
 * The shape of lib/designData.json and the rules it has to follow.
 *
 * The work used to be written out in TypeScript, where the compiler checked
 * it. It is now a data file that the edit page writes and that can still be
 * edited by hand, so these checks stand in for the compiler: the site refuses
 * to build on data that would not render, and the edit page refuses to save it.
 *
 * Nothing here touches the file system, so it is safe to import anywhere.
 */

export interface DesignData {
  projects: DesignProject[];
  /** The archive in reading order. See lib/designArchive.ts. */
  archive: ArchiveEntry[];
}

// Written as records so the compiler complains if a name is added to the type
// and forgotten here.
const capabilityNames: Record<Capability, true> = {
  branding: true,
  campaigns: true,
  motion: true,
  covers: true,
};

const shapeNames: Record<TileShape, true> = {
  square: true,
  wide: true,
  large: true,
  landscape: true,
  banner: true,
  strip: true,
};

export const CAPABILITIES = Object.keys(capabilityNames) as Capability[];
export const TILE_SHAPES = Object.keys(shapeNames) as TileShape[];

/** Lower-case words joined by single hyphens. */
export const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const HEX_COLOUR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
/** A CSS object-position made of keywords, lengths or percentages. */
const FOCUS_PATTERN = /^[a-z0-9.%]+(?: [a-z0-9.%]+)?$/i;

export function isCapability(value: unknown): value is Capability {
  return typeof value === 'string' && value in capabilityNames;
}

export function isTileShape(value: unknown): value is TileShape {
  return typeof value === 'string' && value in shapeNames;
}

export function isHexColour(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOUR.test(value);
}

export function isFocus(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 40 && FOCUS_PATTERN.test(value);
}

/** "Conference Booth — Final" becomes "conference-booth-final". */
export function slugify(text: string, max = 60): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/, '');
}

/** A starting title from a file name: "booth_wall-final.png" becomes "Booth wall final". */
export function titleFromFileName(name: string): string {
  const base = name.replace(/\.[^.]+$/, '');
  const text = base.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return 'Untitled';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The tile a new piece starts with. Nothing here asks for extra room: a wide
 * piece gets a wide tile so it is not cropped to a square, and that is all.
 */
export function shapeForSize(width: number, height: number): TileShape {
  const aspect = width / height;
  if (aspect >= 3) return 'strip';
  if (aspect >= 1.6) return 'wide';
  return 'square';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === 'string';
}

function isFilled(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isPath(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('/') && value.length > 1;
}

function isSize(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * Everything wrong with a set of design data, in plain words. An empty list
 * means it can be rendered.
 */
export function checkDesignData(data: unknown): string[] {
  const problems: string[] = [];
  if (!isRecord(data)) return ['The data must be an object with "projects" and "archive".'];

  const projects = data.projects;
  const archive = data.archive;
  if (!Array.isArray(projects)) problems.push('"projects" must be a list.');
  if (!Array.isArray(archive)) problems.push('"archive" must be a list.');

  const projectIds = new Set<string>();
  const pieceIds = new Set<string>();

  (Array.isArray(projects) ? projects : []).forEach((project, index) => {
    if (!isRecord(project)) {
      problems.push(`Project ${index + 1} must be an object.`);
      return;
    }
    const name = `Project "${isText(project.id) ? project.id : index + 1}"`;
    const need = (ok: boolean, what: string) => {
      if (!ok) problems.push(`${name}: ${what}`);
    };

    if (isText(project.id) && ID_PATTERN.test(project.id)) {
      need(!projectIds.has(project.id), 'another project has the same id.');
      projectIds.add(project.id);
    } else {
      need(false, 'id must be lower-case words joined by hyphens.');
    }
    need(isFilled(project.title), 'title is missing.');
    need(isFilled(project.client), 'client is missing.');
    need(isText(project.discipline), 'discipline must be text.');
    need(isText(project.description), 'description must be text.');
    need(
      Array.isArray(project.capabilities) && project.capabilities.every(isCapability),
      `capabilities must be a list of ${CAPABILITIES.join(', ')}.`
    );
    need(
      project.year === undefined || (typeof project.year === 'number' && Number.isInteger(project.year)),
      'year must be a whole number.'
    );
    need(project.role === undefined || isText(project.role), 'role must be text.');
    need(
      project.tools === undefined || (Array.isArray(project.tools) && project.tools.every(isText)),
      'tools must be a list of names.'
    );
    need(project.order === undefined || typeof project.order === 'number', 'order must be a number.');

    const cover = project.cover;
    if (!isRecord(cover)) {
      need(false, 'cover is missing.');
    } else {
      need(cover.type === 'image' || cover.type === 'video', 'cover type must be image or video.');
      need(isPath(cover.src), 'cover src must be a path starting with "/".');
      need(cover.type !== 'video' || isPath(cover.poster), 'a video cover needs a poster.');
    }

    if (!Array.isArray(project.pieces) || project.pieces.length === 0) {
      need(false, 'it has no pieces.');
      return;
    }
    project.pieces.forEach((piece, pieceIndex) => {
      if (!isRecord(piece)) {
        need(false, `piece ${pieceIndex + 1} must be an object.`);
        return;
      }
      const label = `piece "${isText(piece.id) ? piece.id : pieceIndex + 1}"`;
      const needPiece = (ok: boolean, what: string) => need(ok, `${label}: ${what}`);

      if (isText(piece.id) && ID_PATTERN.test(piece.id)) {
        needPiece(!pieceIds.has(piece.id), 'another piece has the same id.');
        pieceIds.add(piece.id);
      } else {
        needPiece(false, 'id must be lower-case words joined by hyphens.');
      }
      needPiece(piece.type === 'image' || piece.type === 'video', 'type must be image or video.');
      needPiece(isPath(piece.src), 'src must be a path starting with "/".');
      needPiece(isFilled(piece.title), 'title is missing.');
      needPiece(isSize(piece.width) && isSize(piece.height), 'width and height must be above zero.');
      needPiece(isHexColour(piece.tone), 'tone must be a hex colour such as #1a1f23.');
      needPiece(
        piece.capabilities === undefined ||
          (Array.isArray(piece.capabilities) && piece.capabilities.every(isCapability)),
        `capabilities must be a list of ${CAPABILITIES.join(', ')}.`
      );
      needPiece(piece.discipline === undefined || isText(piece.discipline), 'discipline must be text.');
      needPiece(piece.mat === undefined || isHexColour(piece.mat), 'mat must be a hex colour.');
      needPiece(piece.focus === undefined || isFocus(piece.focus), 'focus must be a position such as "right center".');

      if (piece.type === 'video') {
        needPiece(isPath(piece.poster), 'a video needs a poster.');
        needPiece(piece.preview === undefined || isPath(piece.preview), 'preview must be a path.');
        needPiece(
          piece.previewStart === undefined ||
            (typeof piece.previewStart === 'number' && Number.isFinite(piece.previewStart) && piece.previewStart >= 0),
          'previewStart must be a number of seconds.'
        );
        needPiece(piece.hasAudio === undefined || typeof piece.hasAudio === 'boolean', 'hasAudio must be true or false.');
      }
    });
  });

  (Array.isArray(archive) ? archive : []).forEach((entry, index) => {
    if (!isRecord(entry) || !isText(entry.id)) {
      problems.push(`Archive entry ${index + 1} needs an id.`);
      return;
    }
    if (entry.shape !== undefined && !isTileShape(entry.shape)) {
      problems.push(`Archive entry "${entry.id}": shape must be one of ${TILE_SHAPES.join(', ')}.`);
    }
  });

  return problems;
}
