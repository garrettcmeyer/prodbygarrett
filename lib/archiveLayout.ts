/**
 * Layout engine for the design archive grid.
 *
 * The archive is one CSS grid whose columns are equal and whose rows are a
 * quarter of a column tall, so every tile snaps to the same underlying unit:
 * a square is 1 column x 4 rows, a 4:1 banner is 4 columns x 4 rows, and so on.
 *
 * CSS auto-placement cannot promise a hole-free grid at every column count,
 * and it cannot find a clean row to interrupt with the full-width feature, so
 * tiles are placed here instead. The result is deterministic, which lets the
 * server render final positions for all breakpoints (as CSS variables) and
 * media queries pick the right set. No layout shift, no measuring.
 */

export type TileShape =
  /** 1 x 1 */
  | 'square'
  /** 2 x 1, for 2:1-ish pieces */
  | 'wide'
  /** 2 x 2, an emphasised square */
  | 'large'
  /** 3 x 2, the largest tile; for 3:2-ish pieces */
  | 'landscape'
  /** a 4:1 strip that breaks the column rhythm */
  | 'banner'
  /** a half-height 4:1 strip; two of them stack into one `wide` slot */
  | 'strip';

/** Quarter-rows in one square. */
const UNIT = 4;

/**
 * Viewport breakpoints and the column count used from each one up.
 * Mirrored by the media queries in components/designer/archive.module.css.
 */
export const ARCHIVE_BREAKPOINTS = [
  { minWidth: 0, cols: 2 },
  { minWidth: 560, cols: 3 },
  { minWidth: 840, cols: 4 },
  { minWidth: 1100, cols: 5 },
  { minWidth: 1360, cols: 6 },
] as const;

/** The grid stops growing at this content width (px). Mirrored in the CSS. */
export const ARCHIVE_MAX_WIDTH = 1760;

export interface Span {
  /** columns */
  c: number;
  /** quarter-rows */
  r: number;
}

function baseSpan(shape: TileShape, cols: number): Span {
  switch (shape) {
    case 'square':
      return { c: 1, r: UNIT };
    case 'wide':
      return { c: 2, r: UNIT };
    case 'large':
      return { c: 2, r: UNIT * 2 };
    case 'landscape':
      // Full width on a two-column phone grid, where 2 x 1.5 keeps it near 4:3.
      return cols <= 2 ? { c: 2, r: 6 } : { c: 3, r: UNIT * 2 };
    case 'banner':
      // Always 4:1. Full width until there are at least four columns.
      if (cols <= 2) return { c: 2, r: 2 };
      if (cols === 3) return { c: 3, r: 3 };
      return { c: 4, r: UNIT };
    case 'strip':
      return { c: 2, r: 2 };
  }
}

/** How many columns and quarter-rows a shape takes at a given column count. */
export function spanFor(shape: TileShape, cols: number): Span {
  const span = baseSpan(shape, cols);
  // Never wider than the grid, so every tile can always be placed.
  return span.c > cols ? { c: cols, r: span.r } : span;
}

/** The next shape down when a tile has to give way to keep the grid whole. */
const FALLBACK: Record<TileShape, TileShape | null> = {
  landscape: 'large',
  large: 'square',
  banner: 'wide',
  // A lone strip leaves a half-height gap under it; growing it closes the gap.
  strip: 'wide',
  wide: 'square',
  square: null,
};

/**
 * The next shape up. A square shows exactly the same crop at twice the size,
 * and 3:2 is a gentler crop than 2:1 for anything that was given a wide tile.
 */
const GROWN: Partial<Record<TileShape, TileShape>> = {
  square: 'large',
  wide: 'landscape',
};

export interface LayoutEntry {
  id: string;
  shape: TileShape;
  /**
   * True for a piece shown whole on a mat. It can be a square or a wide tile
   * without losing anything, so the engine may switch it to square off a row.
   */
  flexible?: boolean;
}

export interface Placement {
  id: string;
  /** The shape actually used, which can differ from the one requested. */
  shape: TileShape;
  /** 0-based column */
  col: number;
  /** 0-based quarter-row, not counting the feature row */
  row: number;
  c: number;
  r: number;
}

/** Empty cells at the right end of the last row. */
interface Gap {
  col: number;
  row: number;
  c: number;
  r: number;
}

export interface PackedLayout {
  cols: number;
  /** In input order. */
  placements: Placement[];
  /**
   * Quarter-row at which the full-width feature is inserted. Every tile with
   * `row >= featureRow` sits below it. Undefined when there is no feature.
   */
  featureRow?: number;
  /** Total quarter-rows used by tiles. */
  rows: number;
}

interface PassResult {
  placements: Placement[];
  /** Tile ids in the order they were placed. */
  order: string[];
  rows: number;
  /** Empty cells left inside the grid, as [row, col]. */
  holes: Array<[number, number]>;
  /** Points where the grid was a perfect rectangle: tiles placed so far, and the row below them. */
  cuts: Array<{ count: number; row: number }>;
  /** Tiles a ceiling kept out, in the order given. Empty without a ceiling. */
  left: LayoutEntry[];
}

/**
 * One placement pass. Walks the grid cell by cell (left to right, top to
 * bottom) and drops in the earliest remaining tile that fits the first empty
 * cell, so the sequence is respected but a small tile can step forward to
 * close a gap a larger one would leave.
 *
 * With a `ceiling`, only the rows above it are filled: a tile that would reach
 * past it waits, and the pass stops when those rows are full.
 */
function pass(entries: LayoutEntry[], cols: number, ceiling?: number): PassResult {
  const grid: boolean[][] = [];
  const skipped = new Set<string>();
  const remaining = entries.map((entry, index) => ({ ...entry, index }));
  const placed: Array<Placement & { index: number }> = [];
  const cuts: PassResult['cuts'] = [];
  let filled = 0;
  // Row from which unit-height tiles count their alignment. Moves down when a
  // full-width strip of fractional height is placed.
  let base = 0;

  const isFree = (row: number, col: number) =>
    !(grid[row]?.[col] ?? false) && !skipped.has(`${row}:${col}`);

  const firstEmpty = (): [number, number] => {
    for (let row = 0; row < grid.length; row++) {
      for (let col = 0; col < cols; col++) {
        if (isFree(row, col)) return [row, col];
      }
    }
    return [grid.length, 0];
  };

  const fits = (span: Span, row: number, col: number) => {
    if (col + span.c > cols) return false;
    if (ceiling !== undefined && row + span.r > ceiling) return false;
    if (span.c < cols) {
      const step = span.r >= UNIT ? UNIT : span.r;
      if ((row - base) % step !== 0) return false;
    }
    for (let r = row; r < row + span.r; r++) {
      for (let c = col; c < col + span.c; c++) {
        if (!isFree(r, c)) return false;
      }
    }
    return true;
  };

  while (remaining.length > 0) {
    const [row, col] = firstEmpty();
    if (ceiling !== undefined && row >= ceiling) break;
    const next = remaining.findIndex((entry) =>
      fits(spanFor(entry.shape, cols), row, col)
    );

    if (next === -1) {
      // Nothing left fits here. Leave the cell and move on.
      skipped.add(`${row}:${col}`);
      while (grid.length <= row) grid.push(new Array<boolean>(cols).fill(false));
      continue;
    }

    const [entry] = remaining.splice(next, 1);
    const span = spanFor(entry.shape, cols);
    for (let r = row; r < row + span.r; r++) {
      while (grid.length <= r) grid.push(new Array<boolean>(cols).fill(false));
      for (let c = col; c < col + span.c; c++) grid[r][c] = true;
    }
    filled += span.c * span.r;
    if (span.c === cols) base = row + span.r;
    placed.push({ id: entry.id, shape: entry.shape, col, row, ...span, index: entry.index });

    if (skipped.size === 0 && filled === grid.length * cols) {
      cuts.push({ count: placed.length, row: grid.length });
    }
  }

  // Trailing rows that hold nothing but skipped cells are not part of the grid.
  let rows = grid.length;
  while (rows > 0 && !grid[rows - 1].some(Boolean)) rows--;

  const holes: Array<[number, number]> = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      if (!grid[row][col]) holes.push([row, col]);
    }
  }

  return {
    order: placed.map((placement) => placement.id),
    placements: [...placed]
      .sort((a, b) => a.index - b.index)
      .map(({ index: _index, ...placement }) => placement),
    rows,
    holes,
    cuts,
    left: remaining.map(({ index: _index, ...entry }) => entry),
  };
}

/**
 * What is missing from the grid: nothing (null), one rectangle at the right
 * end of the last row (an ordinary ragged ending), or something messier.
 */
function trailingGap(result: PassResult, cols: number): Gap | null | 'irregular' {
  const { holes, rows } = result;
  if (holes.length === 0) return null;

  const top = rows - UNIT;
  if (top < 0) return 'irregular';
  const startCol = Math.min(...holes.map(([, col]) => col));
  const width = cols - startCol;
  if (holes.length !== width * UNIT) return 'irregular';
  for (const [row, col] of holes) {
    if (row < top || col < startCol) return 'irregular';
  }
  return { col: startCol, row: top, c: width, r: UNIT };
}

function withShape(entries: LayoutEntry[], index: number, shape: TileShape): LayoutEntry[] {
  return entries.map((entry, i) => (i === index ? { ...entry, shape } : entry));
}

/** All ways to choose `size` items from `items`, later items first. */
function combinations<T>(items: T[], size: number): T[][] {
  if (size === 0) return [[]];
  const out: T[][] = [];
  for (let i = items.length - 1; i >= size - 1; i--) {
    for (const rest of combinations(items.slice(0, i), size - 1)) {
      out.push([...rest, items[i]]);
    }
  }
  return out;
}

/**
 * Close a ragged last row by switching flexible tiles between square and
 * wide. Growing `gap` squares fills the row; shrinking as many wides as there
 * are tiles in it removes the row. Whichever takes fewer changes wins.
 */
function squareOff(entries: LayoutEntry[], gapCells: number, cols: number): LayoutEntry[] | null {
  const indexesOf = (shape: TileShape) =>
    entries.flatMap((entry, index) => (entry.flexible && entry.shape === shape ? [index] : []));
  const growable = indexesOf('square');
  const shrinkable = indexesOf('wide');
  const lastRowCells = cols - gapCells;

  const attempts: Array<{ indexes: number[]; to: TileShape }> = [];
  for (let size = 1; size <= Math.max(gapCells, lastRowCells); size++) {
    if (size === gapCells && cols >= 2) {
      for (const indexes of combinations(growable, size)) attempts.push({ indexes, to: 'wide' });
    }
    if (size === lastRowCells) {
      for (const indexes of combinations(shrinkable, size)) attempts.push({ indexes, to: 'square' });
    }
  }

  for (const attempt of attempts) {
    let candidate = entries;
    for (const index of attempt.indexes) candidate = withShape(candidate, index, attempt.to);
    if (trailingGap(pass(candidate, cols), cols) === null) return candidate;
  }
  return null;
}

/**
 * A big tile that arrives late can strand the row before it. Try letting it
 * go a little earlier before resorting to shrinking anything.
 */
function reorderTail(entries: LayoutEntry[], cols: number): LayoutEntry[] | null {
  const reach = cols * 2;
  for (let from = entries.length - 1; from >= Math.max(0, entries.length - reach); from--) {
    if (entries[from].shape === 'square') continue;
    for (let to = from - 1; to >= Math.max(0, from - cols); to--) {
      const candidate = [...entries];
      const [moved] = candidate.splice(from, 1);
      candidate.splice(to, 0, moved);
      if (trailingGap(pass(candidate, cols), cols) !== 'irregular') return candidate;
    }
  }
  return null;
}

/** Other shapes a tile could take, and how much each one gives up. */
function alternatives(entry: LayoutEntry): Array<{ shape: TileShape; cost: number }> {
  const out: Array<{ shape: TileShape; cost: number }> = [];
  // A matted piece is shown whole either way, so this costs next to nothing.
  if (entry.flexible && entry.shape === 'square') out.push({ shape: 'wide', cost: 1 });
  if (entry.flexible && entry.shape === 'wide') out.push({ shape: 'square', cost: 1 });
  // Bigger changes the weighting of the page but loses nothing of the piece.
  const grown = GROWN[entry.shape];
  if (grown) out.push({ shape: grown, cost: 2 });
  // Smaller takes emphasis away or crops harder, so it is the last thing to try.
  const smaller = FALLBACK[entry.shape];
  if (smaller && !out.some((option) => option.shape === smaller)) {
    out.push({ shape: smaller, cost: 5 });
  }
  return out;
}

/**
 * Close a ragged last row for good. Whether a set of tiles fills its rows
 * exactly is arithmetic (their area against the column count), so when the
 * cheaper repairs above fail, the only honest fix is to resize something.
 * This tries every resizing of up to three of the last tiles, least costly
 * first, and takes the first that leaves no empty cell anywhere.
 */
function closeGap(entries: LayoutEntry[], cols: number): LayoutEntry[] | null {
  const reach = 10;
  const most = 3;
  const from = Math.max(0, entries.length - reach);
  const options = entries.map((entry, index) => (index >= from ? alternatives(entry) : []));

  interface Change {
    index: number;
    shape: TileShape;
    cost: number;
  }
  const candidates: Change[][] = [];
  const extend = (start: number, chosen: Change[]) => {
    if (chosen.length > 0) candidates.push(chosen);
    if (chosen.length === most) return;
    for (let index = start; index < entries.length; index++) {
      for (const option of options[index]) extend(index + 1, [...chosen, { index, ...option }]);
    }
  };
  extend(from, []);

  // On a tie, change the later tiles and leave the top of the page as curated.
  const weight = (changes: Change[]) =>
    changes.reduce((sum, change) => sum + change.cost + (entries.length - change.index) / 1000, 0);
  candidates.sort((a, b) => weight(a) - weight(b));

  for (const changes of candidates) {
    let candidate = entries;
    for (const change of changes) candidate = withShape(candidate, change.index, change.shape);
    if (pass(candidate, cols).holes.length === 0) return candidate;
  }
  return null;
}

interface Segment {
  placements: Placement[];
  rows: number;
  /** True when the tiles fill their rows exactly, with no empty cell. */
  whole: boolean;
}

/** Lay out a run of tiles so that it ends as cleanly as it can. */
function packSegment(entries: LayoutEntry[], cols: number): Segment {
  if (entries.length === 0) return { placements: [], rows: 0, whole: true };

  const original = new Map(entries.map((entry, index) => [entry.id, index]));
  let working = entries.map((entry) => ({ ...entry }));
  let result = pass(working, cols);
  let gap = trailingGap(result, cols);

  let guard = working.length * 4;
  while (gap === 'irregular' && guard-- > 0) {
    const reordered = reorderTail(working, cols);
    if (reordered) {
      working = reordered;
    } else {
      // Step the last oversized tile down a size and try again.
      let stepped = false;
      for (let i = working.length - 1; i >= 0 && !stepped; i--) {
        const fallback = FALLBACK[working[i].shape];
        if (fallback) {
          working = withShape(working, i, fallback);
          stepped = true;
        }
      }
      if (!stepped) break;
    }
    result = pass(working, cols);
    gap = trailingGap(result, cols);
  }

  if (gap && gap !== 'irregular') {
    const squared = squareOff(working, gap.c, cols);
    if (squared) {
      working = squared;
      result = pass(working, cols);
    }
  }

  if (result.holes.length > 0) {
    const closed = closeGap(working, cols);
    if (closed) {
      working = closed;
      result = pass(working, cols);
    }
  }

  return {
    // Back in the order the caller gave, whatever was shuffled on the way.
    placements: [...result.placements].sort(
      (a, b) => (original.get(a.id) ?? 0) - (original.get(b.id) ?? 0)
    ),
    rows: result.rows,
    whole: result.holes.length === 0,
  };
}

export interface PackOptions {
  /**
   * Put a full-width feature this many rows of tiles from the top, a row being
   * one square tall. It lands exactly there whenever the tiles allow, and
   * otherwise as near as they do. Zero puts it above every tile, and Infinity
   * after the last one.
   */
  featureRows?: number;
}

/** A place where the tiles above form a perfect rectangle, so the feature can follow. */
interface Break {
  /** Quarter-rows of tiles above it. */
  row: number;
  /** The tiles above it, placed. */
  above: Placement[];
}

/** How far from the row asked for the feature may land, in quarter-rows, before a tile is resized. */
const NEAR = UNIT;

/** The break nearest to a row; the higher one when two are equally near. */
function nearest(breaks: Break[], wanted: number): Break | null {
  return breaks.reduce<Break | null>((best, item) => {
    if (!best) return item;
    const nearer = Math.abs(item.row - wanted) - Math.abs(best.row - wanted);
    return nearer < 0 || (nearer === 0 && item.row < best.row) ? item : best;
  }, null);
}

/**
 * A break made from the front of the order: the first few tiles, laid out as
 * a run of their own. `exact` takes only a run that fills the rows asked for
 * with every tile at the size it was given, which a tile going a turn earlier
 * is often enough to do. Otherwise the run may end within a row of there, and
 * may close its last row the way the end of the archive does, by resizing.
 */
function leadingBreak(
  entries: LayoutEntry[],
  cols: number,
  wanted: number,
  exact: boolean
): Break | null {
  const sizes: Array<{ count: number; off: number }> = [];
  let area = 0;
  for (let count = 1; count < entries.length; count++) {
    const span = spanFor(entries[count - 1].shape, cols);
    area += span.c * span.r;
    sizes.push({ count, off: Math.abs(area - wanted * cols) });
    if (area > (wanted + NEAR * 2) * cols) break;
  }
  sizes.sort((a, b) => a.off - b.off || a.count - b.count);

  for (const { count, off } of sizes.slice(0, 6)) {
    if (exact && off !== 0) break;
    const run = entries.slice(0, count);
    const band = packSegment(run, cols);
    if (!band.whole) continue;
    const asGiven = band.placements.every((item, index) => item.shape === run[index].shape);
    if (exact ? band.rows === wanted && asGiven : Math.abs(band.rows - wanted) <= NEAR) {
      return { row: band.rows, above: band.placements };
    }
  }
  return null;
}

/**
 * A break made by filling only the rows asked for. A tile too wide for what is
 * left of them waits until after the feature, and smaller ones step up, so the
 * tiles keep their sizes. If a cell is still left empty, one tile is held back
 * to let the others fit: the latest one that works, and never the first, so
 * the head of the order is disturbed least.
 */
function filledBreak(entries: LayoutEntry[], cols: number, wanted: number): Break | null {
  const fill = (run: LayoutEntry[]): Break | null => {
    const band = pass(run, cols, wanted);
    const full = band.rows === wanted && band.holes.length === 0;
    return full && band.placements.length < entries.length
      ? { row: wanted, above: band.placements }
      : null;
  };

  const runs = [entries];
  // A strip with no second strip to sit on leaves half a row empty under it.
  // Anywhere in the archive it is drawn as a wide tile instead, so here too.
  if (entries.some((entry) => entry.shape === 'strip')) {
    runs.push(
      entries.map((entry) => (entry.shape === 'strip' ? { ...entry, shape: 'wide' as const } : entry))
    );
  }

  for (const run of runs) {
    const filled = fill(run);
    if (filled) return filled;
  }

  for (const run of runs) {
    const tried = pass(run, cols, wanted).order;
    for (let i = tried.length - 1; i > 0; i--) {
      const filled = fill(run.filter((entry) => entry.id !== tried[i]));
      if (filled) return filled;
    }
  }

  return null;
}

/** Lay out `entries` on a grid `cols` wide. */
export function packArchive(
  entries: LayoutEntry[],
  cols: number,
  options: PackOptions = {}
): PackedLayout {
  const target = options.featureRows;

  // With more tiles than fill the rows asked for, the feature goes between
  // them. With fewer there is nothing to put below it, so it follows them all,
  // as it does when asked to (Infinity).
  if (target !== undefined && target > 0 && areaOf(entries, cols) > target * cols) {
    const wanted = Math.round(target * UNIT);
    const probe = pass(entries, cols);
    // Rows where the tiles, placed in their own order, already form a perfect rectangle.
    const given: Break[] = probe.cuts
      .filter((cut) => cut.count < entries.length)
      .map((cut) => {
        const ids = new Set(probe.order.slice(0, cut.count));
        return { row: cut.row, above: probe.placements.filter((item) => ids.has(item.id)) };
      });

    // Exactly where it was asked for if that can be had without resizing a
    // tile; then as near as the order gives; then by resizing; then anywhere.
    const chosen =
      given.find((item) => item.row === wanted) ??
      leadingBreak(entries, cols, wanted, true) ??
      filledBreak(entries, cols, wanted) ??
      nearest(given.filter((item) => Math.abs(item.row - wanted) <= NEAR), wanted) ??
      leadingBreak(entries, cols, wanted, false) ??
      nearest(given, wanted);

    if (chosen) {
      const above = new Map(chosen.above.map((item) => [item.id, item]));
      const below = packSegment(
        entries.filter((entry) => !above.has(entry.id)),
        cols
      );
      const shifted = new Map(
        below.placements.map((item) => [item.id, { ...item, row: item.row + chosen.row }])
      );
      return {
        cols,
        placements: entries.map((entry) => above.get(entry.id) ?? shifted.get(entry.id)!),
        featureRow: chosen.row,
        rows: chosen.row + below.rows,
      };
    }
  }

  const whole = packSegment(entries, cols);
  return {
    cols,
    placements: whole.placements,
    rows: whole.rows,
    // Above every tile when asked for; otherwise after the last one.
    featureRow: target === undefined ? undefined : target <= 0 ? 0 : whole.rows,
  };
}

/** Total squares' worth of area a set of entries wants at `cols` columns. */
export function areaOf(entries: LayoutEntry[], cols: number): number {
  return entries.reduce((sum, entry) => {
    const span = spanFor(entry.shape, cols);
    return sum + (Math.min(span.c, cols) * span.r) / UNIT;
  }, 0);
}

// ---------------------------------------------------------------------------
// Turning placements into CSS
// ---------------------------------------------------------------------------

/** grid-area value for a tile, accounting for the feature's own row. */
export function gridArea(
  item: { col: number; row: number; c: number; r: number },
  featureRow?: number
): string {
  const offset = featureRow !== undefined && item.row >= featureRow ? 1 : 0;
  return `${item.row + 1 + offset} / ${item.col + 1} / span ${item.r} / span ${item.c}`;
}

/** grid-area value for the full-width feature. */
export function featureArea(featureRow: number): string {
  return `${featureRow + 1} / 1 / span 1 / -1`;
}

/** grid-template-rows that gives the feature an auto-height row of its own. */
export function rowTemplate(featureRow?: number): string {
  if (featureRow === undefined) return 'none';
  return featureRow === 0 ? 'auto' : `repeat(${featureRow}, var(--q)) auto`;
}

/**
 * `sizes` for a tile's image: the share of the viewport it spans at each
 * breakpoint. `spans` lines up with ARCHIVE_BREAKPOINTS. `scale` is above 1
 * when the piece is cropped to fill, since the image is then drawn larger than
 * its tile.
 */
export function tileSizes(
  spans: Array<{ c: number; r: number; cols: number }>,
  pieceAspect: number,
  cropped: boolean
): string {
  const share = (span: { c: number; r: number; cols: number }) => {
    const tileAspect = (span.c * UNIT) / span.r;
    const scale = cropped ? Math.max(1, pieceAspect / tileAspect) : 1;
    return (span.c / span.cols) * scale;
  };
  const widest = spans[spans.length - 1];
  const parts = [
    `(min-width: ${ARCHIVE_MAX_WIDTH}px) ${Math.round(share(widest) * ARCHIVE_MAX_WIDTH)}px`,
  ];
  for (let i = spans.length - 1; i > 0; i--) {
    parts.push(
      `(min-width: ${ARCHIVE_BREAKPOINTS[i].minWidth}px) ${Math.round(share(spans[i]) * 100)}vw`
    );
  }
  parts.push(`${Math.round(share(spans[0]) * 100)}vw`);
  return parts.join(', ');
}
