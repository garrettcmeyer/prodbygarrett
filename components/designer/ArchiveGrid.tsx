'use client';

import { useMemo, type CSSProperties } from 'react';
import {
  ARCHIVE_BREAKPOINTS,
  featureArea,
  gridArea,
  packArchive,
  rowTemplate,
  tileSizes,
  type LayoutEntry,
} from '@/lib/archiveLayout';
import {
  archiveFilters,
  featurePieceIds,
  featureRows,
  santaCruzFeature,
  type ArchiveFilter,
} from '@/lib/designArchive';
import {
  archiveSequence,
  getPortfolioPiece,
  portfolioPieces,
  type PortfolioPiece,
} from '@/lib/designProjects';
import ArchiveFeature from './ArchiveFeature';
import ArchiveTile, { type OpenPiece } from './ArchiveTile';
import styles from './archive.module.css';

interface SequencedPiece extends LayoutEntry {
  entry: PortfolioPiece;
}

/**
 * Every archive tile in reading order: the curated sequence first, then any
 * piece nobody has placed yet. Pieces shown in the feature are left out.
 */
const sequence: SequencedPiece[] = (() => {
  const featured = new Set(featurePieceIds);
  const seen = new Set<string>();
  const out: SequencedPiece[] = [];

  const add = (id: string, shape: LayoutEntry['shape']) => {
    const entry = getPortfolioPiece(id);
    if (!entry || featured.has(id) || seen.has(id)) return;
    seen.add(id);
    out.push({ id, shape, flexible: Boolean(entry.piece.mat), entry });
  };

  archiveSequence.forEach((item) => add(item.id, item.shape ?? 'square'));
  portfolioPieces.forEach((item) => add(item.piece.id, 'square'));
  return out;
})();

function cssVars(vars: Record<string, string | number>): CSSProperties {
  return vars as CSSProperties;
}

interface ArchiveGridProps {
  filter: ArchiveFilter;
  /** Keep every tile's label visible. */
  labelled: boolean;
  /** Hold video tiles still, e.g. while the project view is open. */
  motionPaused: boolean;
  onOpen: OpenPiece;
}

/**
 * The archive: one grid of individual pieces, interrupted by the feature.
 * Positions for every breakpoint are worked out here and handed to CSS, so the
 * markup the server sends is already in its final layout.
 */
export default function ArchiveGrid({ filter, labelled, motionPaused, onOpen }: ArchiveGridProps) {
  const view = useMemo(() => {
    const option = archiveFilters.find((item) => item.value === filter) ?? archiveFilters[0];
    const tiles = sequence
      .filter((item) => filter === 'all' || item.entry.capabilities.includes(filter))
      .map((item) => (option.uniform ? { ...item, shape: option.uniform } : item));
    const showFeature = santaCruzFeature.filters.includes(filter);

    const layouts = ARCHIVE_BREAKPOINTS.map((breakpoint, i) => {
      const cols =
        i === 0 && option.phoneCols
          ? option.phoneCols
          : Math.min(breakpoint.cols, option.maxCols ?? breakpoint.cols);
      // The feature interrupts the grid near the top wherever it is shown.
      return packArchive(tiles, cols, showFeature ? { featureRows } : {});
    });

    const gridStyle: Record<string, string | number> = {};
    const featureStyle: Record<string, string> = {};
    layouts.forEach((layout, i) => {
      gridStyle[`--n${i}`] = layout.cols;
      gridStyle[`--t${i}`] = rowTemplate(layout.featureRow);
      if (layout.featureRow !== undefined) {
        featureStyle[`--a${i}`] = featureArea(layout.featureRow);
      }
    });

    const placed = tiles.map((tile, index) => {
      const spans = layouts.map((layout) => {
        const placement = layout.placements[index];
        return { c: placement.c, r: placement.r, cols: layout.cols };
      });
      const style: Record<string, string> = {};
      layouts.forEach((layout, i) => {
        style[`--a${i}`] = gridArea(layout.placements[index], layout.featureRow);
      });
      const { width, height, mat } = tile.entry.piece;
      return {
        ...tile,
        style: cssVars(style),
        sizes: tileSizes(spans, width / height, !mat),
      };
    });

    // Source order follows the widest layout, so reading and tab order match
    // what is on screen there: tiles above the feature, the feature, the rest.
    const widest = layouts[layouts.length - 1];
    const isAbove = (index: number) =>
      widest.featureRow === undefined || widest.placements[index].row < widest.featureRow;

    return {
      showFeature,
      above: placed.filter((_, index) => isAbove(index)),
      below: placed.filter((_, index) => !isAbove(index)),
      gridStyle: cssVars(gridStyle),
      featureStyle: cssVars(featureStyle),
    };
  }, [filter]);

  const renderTile = (tile: (typeof view.above)[number], index: number) => (
    <ArchiveTile
      key={tile.id}
      entry={tile.entry}
      sizes={tile.sizes}
      onOpen={onOpen}
      labelled={labelled}
      motionPaused={motionPaused}
      priority={index < 5}
      className={`${styles.cell} ${styles.fill}`}
      style={tile.style}
    />
  );

  return (
    <div className={styles.archive}>
      <div className={styles.grid} style={view.gridStyle}>
        {view.above.map((tile, index) => renderTile(tile, index))}

        {view.showFeature && (
          <ArchiveFeature
            feature={santaCruzFeature}
            onOpen={onOpen}
            labelled={labelled}
            className={styles.cell}
            style={view.featureStyle}
          />
        )}

        {view.below.map((tile, index) => renderTile(tile, view.above.length + index))}
      </div>
    </div>
  );
}
