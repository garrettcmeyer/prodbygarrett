'use client';

import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { formatTime } from '@/lib/musicSchema';
import styles from './music.module.css';
import { player, type PlayerTrack } from './player';
import { barsPath } from './wave';

interface TrackPlayerProps {
  track: PlayerTrack;
  /** The cut's shape. See lib/musicSchema.ts. */
  wave: string;
  /** The cut's length in seconds. */
  duration: number;
  /** The track's own title, shown when its release has more than one. */
  heading?: string;
}

/** The bars twice: once pale, and once dark and cut off at the point playback has reached. */
function Bars({ id, path, count, className }: { id: string; path: string; count: number; className: string }) {
  const box = `0 0 ${count} 100`;
  return (
    <span className={className}>
      <svg className={styles.bars} viewBox={box} preserveAspectRatio="none" aria-hidden="true">
        <path id={id} d={path} />
      </svg>
      <svg className={`${styles.bars} ${styles.played}`} viewBox={box} preserveAspectRatio="none" aria-hidden="true">
        <use href={`#${id}`} />
      </svg>
    </span>
  );
}

/**
 * One preview: a button, the cut drawn as bars, and a clock. The bars are
 * also where you are in it: click or drag along them to move, or use the
 * arrow keys.
 */
export default function TrackPlayer({ track, wave, duration, heading }: TrackPlayerProps) {
  const state = useSyncExternalStore(player.subscribe, player.getState, player.getServerState);
  const playing = state.key === track.key && state.playing;
  const failed = state.failed === track.key;

  const strip = useRef<HTMLDivElement>(null);
  const clock = useRef<HTMLSpanElement>(null);
  const position = useRef(0);
  const dragging = useRef(false);

  // The position changes many times a second, so it is written straight to
  // the page instead of going through a render.
  useEffect(
    () =>
      player.watch(track.key, (seconds, total, sounding) => {
        position.current = seconds;
        const length = total || duration;
        const node = strip.current;
        if (node) {
          node.style.setProperty('--played', String(length > 0 ? Math.min(1, seconds / length) : 0));
          node.setAttribute('aria-valuenow', String(Math.round(seconds)));
        }
        // The clock counts up while the cut plays or is paused part-way, and
        // otherwise says how long the cut is.
        if (clock.current) {
          clock.current.textContent = formatTime(Math.floor(sounding || seconds > 0 ? seconds : duration));
        }
      }),
    [track.key, duration]
  );

  const id = `wave-${track.key.replace(/[^a-z0-9]+/g, '-')}`;
  const sparse = useMemo(() => barsPath(wave, 100), [wave]);
  const dense = useMemo(() => barsPath(wave, 200), [wave]);

  const seekTo = (clientX: number) => {
    const box = strip.current?.getBoundingClientRect();
    if (!box || box.width === 0) return;
    player.seek(track, Math.max(0, Math.min(1, (clientX - box.left) / box.width)) * duration);
  };

  return (
    <div>
      {heading && <p className={styles.trackTitle}>{heading}</p>}
      <div className={styles.strip}>
        <button
          type="button"
          className={styles.toggle}
          aria-label={playing ? `Pause ${track.title}` : `Play a preview of ${track.title}`}
          onClick={() => player.toggle(track)}
        >
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="currentColor">
            {playing ? <path d="M3.5 2.5H7v11H3.5zM9 2.5h3.5v11H9z" /> : <path d="M4.5 2.2v11.6l9.2-5.8z" />}
          </svg>
        </button>

        <div
          ref={strip}
          className={styles.wave}
          role="slider"
          tabIndex={0}
          aria-label={`Position in the preview of ${track.title}, in seconds`}
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={0}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            dragging.current = true;
            seekTo(event.clientX);
            try {
              // Keeps the drag going when the pointer leaves the strip.
              event.currentTarget.setPointerCapture(event.pointerId);
            } catch {
              // Not every pointer can be held. The click has already landed.
            }
          }}
          onPointerMove={(event) => {
            if (dragging.current) seekTo(event.clientX);
          }}
          onPointerUp={() => {
            dragging.current = false;
          }}
          onPointerCancel={() => {
            dragging.current = false;
          }}
          onKeyDown={(event) => {
            const step = event.shiftKey ? 10 : 2;
            if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
              event.preventDefault();
              player.seek(track, Math.min(duration, position.current + step));
            } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
              event.preventDefault();
              player.seek(track, Math.max(0, position.current - step));
            } else if (event.key === 'Home') {
              event.preventDefault();
              player.seek(track, 0);
            } else if (event.key === ' ' || event.key === 'Enter') {
              event.preventDefault();
              player.toggle(track);
            }
          }}
        >
          <Bars id={`${id}-a`} path={sparse} count={100} className={styles.sparse} />
          <Bars id={`${id}-b`} path={dense} count={200} className={styles.dense} />
        </div>

        <span ref={clock} className={styles.clock}>
          {formatTime(Math.floor(duration))}
        </span>
      </div>
      {failed && (
        <p role="alert" className={styles.failed}>
          This preview would not play.
        </p>
      )}
    </div>
  );
}
