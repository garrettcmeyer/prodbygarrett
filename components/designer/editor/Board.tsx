'use client';

import Image from 'next/image';
import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { featureArea, gridArea, rowTemplate, type Placement } from '@/lib/archiveLayout';
import archive from '../archive.module.css';
import styles from './editor.module.css';
import { stillOf, type Located } from './model';

export interface BoardTile {
  id: string;
  located: Located;
  placement: Placement;
}

interface BoardProps {
  tiles: BoardTile[];
  cols: number;
  /** Quarter-row the feature sits at, when it is shown. */
  featureRow?: number;
  featureName: string;
  onOpenFeature: () => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  /**
   * While a tile is carried: show the grid as it would be with that tile just
   * before or after another one, or as it was (`null`).
   */
  onPreview: (move: Move | null) => void;
  /** The carried tile was let go. `move` is where it goes, or `null` to stay put. */
  onDrop: (id: string, move: Move | null) => void;
  /** Cap on the board's width, for looking at a narrow layout on a wide screen. */
  maxWidth?: number;
}

export interface Move {
  id: string;
  targetId: string;
  side: 'before' | 'after';
}

interface Carry {
  id: string;
  x: number;
  y: number;
  /** Where the tile goes if it is let go now. This is what the grid shows. */
  move: Move | null;
  /** Where the pointer was, on the page, when the grid last rearranged. */
  changedAt: { x: number; y: number } | null;
  /** A place the pointer has reached but not yet rested on. */
  pending: string | null;
}

/** How far the pointer travels before a press becomes a drag. */
const SLOP = 6;
/** How far it travels after the grid rearranges before it can do so again. */
const SETTLE_DISTANCE = 12;
/** How long the pointer rests on a tile before the grid rearranges around it. */
const DWELL = 70;
/** How long the tiles take to slide into a new arrangement. */
const SLIDE = 0.28;
/** Height taken by the site's bar and this page's bar, which sit over the board. */
const TOP_BARS = 130;

/**
 * The archive as a grid that can be rearranged. A tile is pressed to select
 * it and dragged to move it. What is being edited is the order, and the grid
 * packs that order as tightly as it can, so a tile does not always land in
 * the exact gap it was dropped on. To keep that from being a surprise, the
 * grid rearranges while the tile is carried: what is on screen at the moment
 * of letting go is what is kept.
 */
export default function Board({
  tiles,
  cols,
  featureRow,
  featureName,
  onOpenFeature,
  selectedId,
  onSelect,
  onPreview,
  onDrop,
  maxWidth,
}: BoardProps) {
  const reduceMotion = useReducedMotion();
  const board = useRef<HTMLDivElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [lifted, setLifted] = useState<string | null>(null);

  // The latest props, for the pointer handlers that outlive a render.
  const latest = useRef({ onPreview, onDrop });
  latest.current = { onPreview, onDrop };
  /** Set while a tile is carried, so letting go of it is not also taken as a click. */
  const carried = useRef(false);

  useEffect(() => {
    const node = board.current;
    if (!node) return;
    const measure = () => setWidth(Math.round(node.clientWidth / 40) * 40);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const press = useCallback((event: PointerEvent<HTMLButtonElement>, id: string) => {
    // A finger scrolls the page, so only a mouse or a pen carries a tile.
    // Either way, a plain press is a click and selects the tile.
    if (event.button !== 0 || event.pointerType === 'touch') return;
    const origin = event.currentTarget;
    const start = { x: event.clientX, y: event.clientY };
    let carry: Carry | null = null;
    let frame = 0;
    let dwell = 0;

    /**
     * The tile whose place in the grid contains a point, and which half of it.
     * This goes by where tiles belong, not where they are drawn, so a tile
     * that is still sliding to a new place is not hit on its way past.
     */
    const tileAt = (x: number, y: number, skip: string): Move | null => {
      const frameNode = board.current;
      if (!frameNode) return null;
      const edge = frameNode.getBoundingClientRect();
      for (const element of Array.from(frameNode.querySelectorAll<HTMLElement>('[data-tile-id]'))) {
        const tileId = element.dataset.tileId;
        if (!tileId || tileId === skip) continue;
        const left = edge.left + element.offsetLeft;
        const top = edge.top + element.offsetTop;
        if (x < left || x >= left + element.offsetWidth || y < top || y >= top + element.offsetHeight) continue;
        return { id: skip, targetId: tileId, side: x < left + element.offsetWidth / 2 ? 'before' : 'after' };
      }
      return null;
    };

    // Work out where the carried tile would go, and show the grid that way.
    // `now` skips the short rest, for the moment the tile is let go.
    const aim = (now = false) => {
      if (!carry) return;
      const node = ghost.current;
      if (node) node.style.transform = `translate(${carry.x + 14}px, ${carry.y + 14}px)`;

      // Rearranging moves other tiles under a pointer that has not moved,
      // which would rearrange again, and so on. So after each change the
      // pointer has to go somewhere before the grid follows it again.
      const here = { x: carry.x + window.scrollX, y: carry.y + window.scrollY };
      if (carry.changedAt && Math.hypot(here.x - carry.changedAt.x, here.y - carry.changedAt.y) < SETTLE_DISTANCE) {
        return;
      }

      const hit = tileAt(carry.x, carry.y, carry.id);
      const wanted = hit ? `${hit.targetId} ${hit.side}` : null;
      const showing = carry.move ? `${carry.move.targetId} ${carry.move.side}` : null;
      if (!hit || wanted === showing) {
        window.clearTimeout(dwell);
        carry.pending = null;
        return;
      }

      const apply = () => {
        if (!carry) return;
        carry.move = hit;
        carry.pending = null;
        carry.changedAt = { x: carry.x + window.scrollX, y: carry.y + window.scrollY };
        latest.current.onPreview(hit);
      };

      if (now) {
        window.clearTimeout(dwell);
        apply();
      } else if (carry.pending !== wanted) {
        // Passing over a tile does nothing. Resting on it does.
        carry.pending = wanted;
        window.clearTimeout(dwell);
        dwell = window.setTimeout(apply, DWELL);
      }
    };

    // Carrying a tile to the edge of the window scrolls the page under it.
    const drift = () => {
      if (!carry) return;
      const top = TOP_BARS + 40;
      const bottom = window.innerHeight - 60;
      let by = 0;
      if (carry.y < top) by = -Math.min(26, (top - carry.y) / 3 + 4);
      else if (carry.y > bottom) by = Math.min(26, (carry.y - bottom) / 3 + 4);
      if (by !== 0) {
        window.scrollBy(0, by);
        aim();
      }
      frame = requestAnimationFrame(drift);
    };

    const lift = () => {
      carried.current = true;
      carry = { id, x: start.x, y: start.y, move: null, changedAt: null, pending: null };
      setLifted(id);
      const node = ghost.current;
      if (node) {
        const rect = origin.getBoundingClientRect();
        const scale = 150 / Math.max(rect.width, rect.height);
        node.style.width = `${Math.round(rect.width * scale)}px`;
        node.style.height = `${Math.round(rect.height * scale)}px`;
        const image = origin.querySelector('img');
        node.style.backgroundImage = image ? `url("${image.currentSrc || image.src}")` : 'none';
        node.style.backgroundColor = origin.style.getPropertyValue('--tone') || '#f5f5f5';
        node.hidden = false;
      }
      frame = requestAnimationFrame(drift);
    };

    const onScroll = () => aim();

    const finish = (drop: boolean) => {
      // Let go before the pointer had rested: go by where it is.
      if (drop) aim(true);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('scroll', onScroll);
      window.clearTimeout(dwell);
      cancelAnimationFrame(frame);
      if (ghost.current) ghost.current.hidden = true;
      const done = carry;
      carry = null;
      setLifted(null);
      if (!done) return;
      // The click that follows letting go arrives before this runs.
      window.setTimeout(() => {
        carried.current = false;
      }, 60);
      latest.current.onDrop(done.id, drop ? done.move : null);
    };

    const move = (next: globalThis.PointerEvent) => {
      if (!carry) {
        if (Math.hypot(next.clientX - start.x, next.clientY - start.y) < SLOP) return;
        lift();
      }
      carry!.x = next.clientX;
      carry!.y = next.clientY;
      aim();
    };
    const up = () => finish(true);
    const cancel = () => finish(false);
    const key = (next: KeyboardEvent) => {
      if (next.key !== 'Escape' || !carry) return;
      next.stopPropagation();
      finish(false);
    };

    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key, true);
    window.addEventListener('scroll', onScroll, { passive: true });
  }, []);

  const gridStyle = {
    '--n': cols,
    gridTemplateRows: rowTemplate(featureRow),
  } as CSSProperties;

  return (
    <div
      ref={board}
      className={[styles.board, lifted ? styles.carrying : ''].filter(Boolean).join(' ')}
      style={maxWidth ? { maxWidth } : undefined}
    >
      <div className={styles.grid} style={gridStyle}>
        {tiles.map(({ id, located, placement }) => {
          const { piece, project } = located;
          // Cropped pieces are drawn larger than their tile, so ask for more.
          const tileAspect = (placement.c * 4) / placement.r;
          const grow = piece.mat ? 1 : Math.max(1, piece.width / piece.height / tileAspect);
          const sizes = `${Math.max(120, Math.round(((width || 1200) * placement.c * grow) / cols))}px`;

          return (
            <motion.button
              key={id}
              type="button"
              layout={reduceMotion ? false : 'position'}
              transition={{ duration: SLIDE, ease: [0.2, 0.7, 0.2, 1] }}
              className={styles.tile}
              style={{
                gridArea: gridArea(placement, featureRow),
                ['--tone' as string]: piece.mat ?? piece.tone,
              }}
              data-tile-id={id}
              data-lifted={lifted === id || undefined}
              aria-pressed={selectedId === id}
              aria-label={`${piece.title}, ${project.title}`}
              onPointerDown={(event) => press(event, id)}
              onDragStart={(event) => event.preventDefault()}
              onClick={() => {
                if (!carried.current) onSelect(id);
              }}
            >
              <span className={archive.media}>
                {piece.mat ? (
                  <span className={archive.mat}>
                    <Image src={stillOf(piece)} alt="" fill sizes={sizes} draggable={false} className={archive.matted} />
                  </span>
                ) : (
                  <Image
                    src={stillOf(piece)}
                    alt=""
                    fill
                    sizes={sizes}
                    draggable={false}
                    className={archive.cover}
                    style={piece.focus ? { objectPosition: piece.focus } : undefined}
                  />
                )}
              </span>
              {piece.type === 'video' && <span className={styles.kind}>Video</span>}
            </motion.button>
          );
        })}

        {featureRow !== undefined && (
          <div className={styles.feature} style={{ gridArea: featureArea(featureRow) }}>
            <p>
              {featureName} feature
              <span className="block text-neutral-400">
                Laid out in code, so it is not arranged here. It sits near the top, where the tiles
                above it end in a clean row.
              </span>
            </p>
            <button
              type="button"
              onClick={onOpenFeature}
              className="underline decoration-neutral-500 decoration-1 underline-offset-[5px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
            >
              Edit its project
            </button>
          </div>
        )}
      </div>

      <div ref={ghost} className={styles.ghost} hidden aria-hidden="true" />
    </div>
  );
}
