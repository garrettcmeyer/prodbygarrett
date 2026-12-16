'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { TextButton } from '@/components/designer/editor/fields';
import { messageOf } from '@/components/designer/editor/model';
import { formatTime, type MusicTrack } from '@/lib/musicSchema';
import { FADE_OUT, SHORTEST_CUT } from '@/lib/musicEditor/accepts';
import type { Levels } from '@/lib/musicEditor/types';
import { loadMaster, masterSound } from './client';
import styles from './editor.module.css';
import { formatMoment, MomentField } from './fields';

interface TrimmerProps {
  releaseId: string;
  track: MusicTrack;
  /**
   * Publish a different stretch of the song. `nudge` marks one of a run of
   * small steps, which are saved together once they stop.
   */
  onCut: (start: number, end: number, nudge: boolean) => void;
  /** Songs cannot be cut on this computer, so the cut can be heard but not moved. */
  fixed: boolean;
}

interface Cut {
  start: number;
  end: number;
}

/** The strip's drawn height, in CSS pixels, inside its border. */
const HEIGHT = 110;
/** A bar and the gap after it, in CSS pixels. */
const PITCH = 3;
const BAR = 2;
/** How close to an end of the cut a press has to land to take hold of it, in pixels. */
const GRAB = 9;
/** How much of the cut "Play the ending" plays, in seconds. */
const ENDING = 4;

const tenth = (seconds: number) => Math.round(seconds * 10) / 10;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Only one song plays at a time, however many are on the page. */
let sounding: HTMLAudioElement | null = null;

/**
 * The whole song as bars, loudest stretches tallest. Heights come from the
 * average level of each stretch against the loudest stretch in the song, with
 * the same curve the public page draws its previews with, so a chorus stands
 * out from a verse the way it does there.
 */
function drawSong(levels: Levels, width: number, ratio: number, colour: string): HTMLCanvasElement {
  const picture = document.createElement('canvas');
  picture.width = Math.max(1, Math.round(width * ratio));
  picture.height = Math.round(HEIGHT * ratio);
  const context = picture.getContext('2d');
  if (!context) return picture;
  context.scale(ratio, ratio);
  context.fillStyle = colour;

  const count = levels.rms.length;
  const bars = Math.max(1, Math.floor(width / PITCH));
  const heights: number[] = [];
  let loudest = 1;
  for (let bar = 0; bar < bars; bar++) {
    const from = Math.floor((bar / bars) * count);
    const to = Math.max(from + 1, Math.floor(((bar + 1) / bars) * count));
    let energy = 0;
    for (let slice = from; slice < to && slice < count; slice++) energy += levels.rms[slice] ** 2;
    const level = Math.sqrt(energy / (to - from));
    heights.push(level);
    loudest = Math.max(loudest, level);
  }
  heights.forEach((level, bar) => {
    const height = Math.max(1, (HEIGHT - 12) * (level / loudest) ** 2);
    context.fillRect((bar / bars) * width, (HEIGHT - height) / 2, BAR, height);
  });
  return picture;
}

/**
 * Choosing what is published of a song: its preview, which the code calls
 * the cut. The whole song is drawn and the preview is the marked stretch.
 * Click anywhere to listen from there, drag the stretch to move it, or drag
 * one of its ends.
 */
export default function Trimmer({ releaseId, track, onCut, fixed }: TrimmerProps) {
  const [levels, setLevels] = useState<Levels | null>(null);
  const [length, setLength] = useState(track.length);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    const control = new AbortController();
    setLevels(null);
    setProblem(null);
    setLength(track.length);
    loadMaster(releaseId, track.id, control.signal).then(
      (info) => {
        setLevels(info.levels);
        setLength(info.length);
      },
      (error) => {
        if (!control.signal.aborted) setProblem(messageOf(error));
      }
    );
    return () => control.abort();
    // track.length is only where to start from until the song has been read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [releaseId, track.id, track.master]);

  // The cut as it is being dragged, until it is let go of.
  const [draft, setDraft] = useState<Cut | null>(null);
  const cut: Cut = draft ?? { start: track.start, end: track.end };

  const commit = (start: number, end: number, nudge: boolean) => {
    setDraft(null);
    if (Math.abs(start - track.start) < 0.005 && Math.abs(end - track.end) < 0.005) return;
    onCut(start, end, nudge);
  };

  // -------------------------------------------------------------------------
  // Drawing
  // -------------------------------------------------------------------------

  const strip = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const node = strip.current;
    if (!node) return;
    const measure = () => setWidth(Math.round(node.clientWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // The song is drawn twice, once as it looks inside the cut and once as it
  // looks outside, so moving the cut only has to copy from one or the other.
  const pictures = useMemo(() => {
    if (!levels || width === 0) return null;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    return {
      inside: drawSong(levels, width, ratio, '#0a0a0a'),
      outside: drawSong(levels, width, ratio, '#c8c8c8'),
    };
  }, [levels, width]);

  useEffect(() => {
    const node = canvas.current;
    if (!node || !pictures) return;
    const { inside, outside } = pictures;
    if (node.width !== outside.width || node.height !== outside.height) {
      node.width = outside.width;
      node.height = outside.height;
    }
    const context = node.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, node.width, node.height);
    context.drawImage(outside, 0, 0);
    const from = Math.round((cut.start / length) * node.width);
    const to = Math.round((cut.end / length) * node.width);
    if (to > from) {
      context.clearRect(from, 0, to - from, node.height);
      context.drawImage(inside, from, 0, to - from, node.height, from, 0, to - from, node.height);
    }
  }, [pictures, cut.start, cut.end, length]);

  // -------------------------------------------------------------------------
  // Listening
  // -------------------------------------------------------------------------

  const audio = useRef<HTMLAudioElement | null>(null);
  /** Where playing stops, when it is the cut that is being played. */
  const stopAt = useRef<number | null>(null);
  const head = useRef<HTMLDivElement>(null);
  const clock = useRef<HTMLSpanElement>(null);
  const [playing, setPlaying] = useState(false);
  /** Where listening has got to, once anything has been listened to. */
  const [heard, setHeard] = useState<number | null>(null);

  const place = (seconds: number) => {
    if (head.current) head.current.style.left = `${clamp(seconds / length, 0, 1) * 100}%`;
    if (clock.current) clock.current.textContent = formatMoment(seconds);
  };

  const player = (): HTMLAudioElement => {
    if (audio.current) return audio.current;
    const node = new Audio();
    node.preload = 'auto';
    node.src = masterSound(releaseId, track.id, track.master);
    // A song that has been put away (see below) may still have something to
    // say. It is no longer listened to.
    const mine = () => audio.current === node;
    const stopped = () => {
      if (!mine()) return;
      setPlaying(false);
      setHeard(node.currentTime);
    };
    node.addEventListener('play', () => {
      if (mine()) setPlaying(true);
    });
    node.addEventListener('pause', stopped);
    // Reaching the end of the song is not a pause, as far as a browser is concerned.
    node.addEventListener('ended', stopped);
    node.addEventListener('error', () => {
      if (!mine()) return;
      setPlaying(false);
      setProblem('The song would not play in this browser.');
    });
    audio.current = node;
    return node;
  };

  // A different song, or a new file for this one: stop and start afresh.
  useEffect(
    () => () => {
      const node = audio.current;
      audio.current = null;
      if (node) {
        node.pause();
        node.removeAttribute('src');
        node.load();
        if (sounding === node) sounding = null;
      }
      stopAt.current = null;
      setPlaying(false);
      setHeard(null);
    },
    [releaseId, track.id, track.master]
  );

  const play = (from: number, until: number | null) => {
    const node = player();
    if (sounding && sounding !== node) sounding.pause();
    sounding = node;
    stopAt.current = until;
    node.volume = 1;
    try {
      node.currentTime = clamp(from, 0, Math.max(0, length - 0.05));
    } catch {
      // Not ready to be moved yet: it starts from the beginning.
    }
    setHeard(from);
    place(from);
    node.play().catch(() => undefined);
  };

  const stop = () => audio.current?.pause();

  // While it plays: move the line along, and when it is the cut that is
  // playing, end it the way the published file ends, fading out after its end.
  useEffect(() => {
    if (!playing) return;
    const node = audio.current;
    if (!node) return;
    const follow = () => {
      const now = node.currentTime;
      const until = stopAt.current;
      if (until !== null) {
        const fade = Math.min(FADE_OUT, Math.max(0, length - until));
        const over = now - until;
        if (over >= fade) {
          node.pause();
          node.volume = 1;
          stopAt.current = null;
        } else {
          node.volume = over > 0 ? clamp(1 - over / fade, 0, 1) : 1;
        }
      }
      if (head.current) head.current.style.left = `${clamp(now / length, 0, 1) * 100}%`;
      if (clock.current) clock.current.textContent = formatMoment(now);
    };
    let frame = 0;
    const tick = () => {
      follow();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    // A window that is not in front is given few frames, if any. The player
    // still reports where it is a few times a second, which is enough to stop
    // at the right place.
    node.addEventListener('timeupdate', follow);
    return () => {
      cancelAnimationFrame(frame);
      node.removeEventListener('timeupdate', follow);
    };
  }, [playing, length]);

  // -------------------------------------------------------------------------
  // Moving the cut
  // -------------------------------------------------------------------------

  const drag = useRef<{
    kind: 'start' | 'end' | 'move' | 'listen';
    x: number;
    moment: number;
    from: Cut;
    moved: boolean;
  } | null>(null);
  const [carrying, setCarrying] = useState(false);

  const momentAt = (clientX: number): number => {
    const box = strip.current?.getBoundingClientRect();
    if (!box || box.width === 0) return 0;
    return clamp((clientX - box.left) / box.width, 0, 1) * length;
  };

  /** One end moved to `moment`, never closer to the other end than the shortest cut. */
  const withStart = (from: Cut, moment: number): Cut => ({
    start: clamp(tenth(moment), 0, Math.floor((from.end - SHORTEST_CUT) * 10) / 10),
    end: from.end,
  });
  const withEnd = (from: Cut, moment: number): Cut => ({
    start: from.start,
    end: clamp(tenth(moment), Math.ceil((from.start + SHORTEST_CUT) * 10) / 10, length),
  });
  /** The whole cut moved so that it starts at `moment`, kept inside the song. */
  const movedTo = (from: Cut, moment: number): Cut => {
    const span = from.end - from.start;
    const start = clamp(tenth(moment), 0, Math.max(0, length - span));
    return { start, end: Math.min(length, start + span) };
  };

  /** The cut ending at `moment`. If that is before it starts, the whole cut moves back to end there. */
  const endingAt = (from: Cut, moment: number): Cut =>
    moment >= from.start + SHORTEST_CUT ? withEnd(from, moment) : movedTo(from, moment - (from.end - from.start));

  const ready = levels !== null && !problem;

  const nudge = (end: 'start' | 'end', event: React.KeyboardEvent) => {
    if (fixed || !ready) return;
    const step = event.shiftKey ? 1 : 0.1;
    const by = event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -step : event.key === 'ArrowRight' || event.key === 'ArrowUp' ? step : 0;
    if (by === 0) return;
    event.preventDefault();
    const next = end === 'start' ? withStart(cut, cut.start + by) : withEnd(cut, cut.end + by);
    commit(next.start, next.end, true);
  };

  const span = cut.end - cut.start;
  const startShare = `${clamp(cut.start / length, 0, 1) * 100}%`;
  const endShare = `${clamp(cut.end / length, 0, 1) * 100}%`;

  return (
    <div>
      <div
        ref={strip}
        className={styles.strip}
        data-carrying={carrying ? '' : undefined}
        data-fixed={fixed ? '' : undefined}
        onPointerDown={(event) => {
          if (event.button !== 0 || !ready) return;
          const box = event.currentTarget.getBoundingClientRect();
          const x = event.clientX - box.left;
          const startX = (cut.start / length) * box.width;
          const endX = (cut.end / length) * box.width;
          const nearStart = Math.abs(x - startX);
          const nearEnd = Math.abs(x - endX);
          const kind = fixed
            ? 'listen'
            : Math.min(nearStart, nearEnd) <= GRAB
              ? nearStart <= nearEnd
                ? 'start'
                : 'end'
              : x > startX && x < endX
                ? 'move'
                : 'listen';
          drag.current = { kind, x: event.clientX, moment: momentAt(event.clientX), from: cut, moved: false };
          try {
            // Keeps the drag going when the pointer leaves the strip.
            event.currentTarget.setPointerCapture(event.pointerId);
          } catch {
            // Not every pointer can be held.
          }
        }}
        onPointerMove={(event) => {
          const held = drag.current;
          if (!held || held.kind === 'listen') return;
          if (!held.moved && Math.abs(event.clientX - held.x) < 3) return;
          held.moved = true;
          setCarrying(true);
          const moment = momentAt(event.clientX);
          setDraft(
            held.kind === 'start'
              ? withStart(held.from, moment)
              : held.kind === 'end'
                ? withEnd(held.from, moment)
                : movedTo(held.from, held.from.start + (moment - held.moment))
          );
        }}
        onPointerUp={() => {
          const held = drag.current;
          drag.current = null;
          setCarrying(false);
          if (!held) return;
          if (held.moved && draft) commit(draft.start, draft.end, false);
          // A press that went nowhere is a click: listen from there.
          else if (!held.moved) play(held.moment, null);
        }}
        onPointerCancel={() => {
          drag.current = null;
          setCarrying(false);
          setDraft(null);
        }}
      >
        <div className={styles.region} style={{ left: startShare, width: `${clamp(span / length, 0, 1) * 100}%` }} />
        <canvas ref={canvas} className={styles.canvas} aria-hidden="true" />
        {!ready && <p className={styles.waiting}>{problem ? '' : 'Reading the song'}</p>}
        {ready && (
          <>
            <div
              className={`${styles.handle} ${styles.handleStart}`}
              style={{ left: startShare }}
              role="slider"
              tabIndex={fixed ? -1 : 0}
              aria-label={`Start of the preview of ${track.title}, in seconds`}
              aria-valuemin={0}
              aria-valuemax={Math.floor(cut.end - SHORTEST_CUT)}
              aria-valuenow={cut.start}
              aria-valuetext={formatMoment(cut.start)}
              aria-disabled={fixed || undefined}
              onKeyDown={(event) => nudge('start', event)}
            />
            <div
              className={`${styles.handle} ${styles.handleEnd}`}
              style={{ left: endShare }}
              role="slider"
              tabIndex={fixed ? -1 : 0}
              aria-label={`End of the preview of ${track.title}, in seconds`}
              aria-valuemin={Math.ceil(cut.start + SHORTEST_CUT)}
              aria-valuemax={Math.floor(length)}
              aria-valuenow={cut.end}
              aria-valuetext={formatMoment(cut.end)}
              aria-disabled={fixed || undefined}
              onKeyDown={(event) => nudge('end', event)}
            />
          </>
        )}
        <div ref={head} className={styles.head} hidden={heard === null} />
      </div>

      {problem && (
        <p role="alert" className="mt-2 max-w-[80ch] text-[15px] leading-snug text-red-700">
          {problem}
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-end gap-x-5 gap-y-3 text-[15px] leading-snug">
        <MomentField
          label="Starts at"
          value={cut.start}
          disabled={fixed || !ready}
          onChange={(seconds) => {
            const next = withStart(cut, seconds);
            commit(next.start, next.end, false);
          }}
        />
        <MomentField
          label="Ends at"
          value={cut.end}
          disabled={fixed || !ready}
          onChange={(seconds) => {
            const next = withEnd(cut, seconds);
            commit(next.start, next.end, false);
          }}
        />
        <p className="pb-[7px] tabular-nums text-neutral-500">
          {span.toFixed(1)} seconds of {formatTime(length)}
        </p>

        <div className="flex flex-wrap items-baseline gap-x-5 gap-y-2 pb-[7px]">
          {playing ? (
            <TextButton strong onClick={stop}>
              Stop
            </TextButton>
          ) : (
            <TextButton strong disabled={!ready} onClick={() => play(cut.start, cut.end)}>
              Play the preview
            </TextButton>
          )}
          <TextButton disabled={!ready} onClick={() => play(Math.max(cut.start, cut.end - ENDING), cut.end)}>
            Play its ending
          </TextButton>
          {heard !== null && !fixed && (
            <>
              <TextButton
                disabled={!ready}
                onClick={() => {
                  const next = movedTo(cut, audio.current?.currentTime ?? heard);
                  commit(next.start, next.end, false);
                }}
              >
                Start the preview here
              </TextButton>
              <TextButton
                disabled={!ready}
                onClick={() => {
                  const next = endingAt(cut, audio.current?.currentTime ?? heard);
                  commit(next.start, next.end, false);
                }}
              >
                End it here
              </TextButton>
            </>
          )}
          <span ref={clock} className="tabular-nums text-neutral-500" hidden={heard === null}>
            {formatMoment(heard ?? 0)}
          </span>
        </div>
      </div>
    </div>
  );
}
