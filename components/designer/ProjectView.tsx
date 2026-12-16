'use client';

import Image, { getImageProps } from 'next/image';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'framer-motion';
import {
  designProjects,
  getDesignProject,
  portfolioPieces,
  type DesignPiece,
  type DesignProject,
  type PortfolioPiece,
} from '@/lib/designProjects';
import ArchiveTile from './ArchiveTile';
import { planFlight, type Flight, type Launch } from './launch';
import styles from './archive.module.css';

export interface ProjectTarget {
  projectId: string;
  /** The piece the view opens on. */
  pieceId: string;
}

interface ProjectViewProps {
  target: ProjectTarget | null;
  /** The thumbnail the view was opened from, if it should grow out of one. */
  launch: Launch | null;
  onClose: () => void;
  /** Jump to another project from the related work. */
  onNavigate: (target: ProjectTarget) => void;
}

const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

const FOCUSABLE = 'a[href], button:not([disabled]), video[controls], [tabindex]:not([tabindex="-1"])';

const FLIGHT_MS = 550;
const FLIGHT_EASING = 'cubic-bezier(0.32, 0.72, 0, 1)';
const HANDOVER_MS = 200;

/**
 * Full-screen view of one project. It opens on the piece that was clicked,
 * runs on through the rest of the project in order, and ends with related
 * work. The archive stays where it was underneath, so closing returns to the
 * same scroll position.
 */
export default function ProjectView({ target, launch, onClose, onNavigate }: ProjectViewProps) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;

  const project = target ? getDesignProject(target.projectId) : undefined;

  return createPortal(
    <AnimatePresence>
      {target && project && (
        <ProjectDialog
          key="project-view"
          project={project}
          pieceId={target.pieceId}
          launch={launch}
          onClose={onClose}
          onNavigate={onNavigate}
        />
      )}
    </AnimatePresence>,
    document.body
  );
}

interface ProjectDialogProps {
  project: DesignProject;
  pieceId: string;
  launch: Launch | null;
  onClose: () => void;
  onNavigate: (target: ProjectTarget) => void;
}

function ProjectDialog({ project, pieceId, launch, onClose, onNavigate }: ProjectDialogProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const leadFrame = useRef<HTMLDivElement>(null);
  const standIn = useRef<HTMLDivElement>(null);
  const standInImage = useRef<HTMLImageElement>(null);
  const reduceMotion = useReducedMotion();
  const present = useIsPresent();
  const total = project.pieces.length;

  // The clicked piece leads; the project then carries on from there and wraps
  // round, so a seven-frame carousel opened on frame 4 reads 4, 5, 6, 7, 1, 2, 3.
  const ordered = useMemo(() => {
    const start = Math.max(0, project.pieces.findIndex((piece) => piece.id === pieceId));
    return project.pieces.map((_, offset) => project.pieces[(start + offset) % total]);
  }, [project, pieceId, total]);

  const related = useMemo(() => relatedTo(project), [project]);

  // Lock the page behind. It keeps its scroll position for when this closes.
  // Done before the first paint, so nothing measured below shifts afterwards.
  useIsomorphicLayoutEffect(() => {
    const { body, documentElement } = document;
    const scrollbar = window.innerWidth - documentElement.clientWidth;
    const previous = { overflow: body.style.overflow, paddingRight: body.style.paddingRight };
    body.style.overflow = 'hidden';
    if (scrollbar > 0) body.style.paddingRight = `${scrollbar}px`;
    return () => {
      body.style.overflow = previous.overflow;
      body.style.paddingRight = previous.paddingRight;
    };
  }, []);

  // Esc closes; Tab stays inside the view.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab' || !scroller.current) return;
      const focusable = Array.from(scroller.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === scroller.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  // Start at the top, with focus inside, each time a project or piece opens.
  useIsomorphicLayoutEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
    scroller.current?.focus({ preventScroll: true });
  }, [project.id, pieceId]);

  // The opening transition: the clicked thumbnail grows into the lead piece.
  // A stand-in image is laid out over the lead frame and starts transformed
  // back onto the thumbnail (see launch.ts). The frame itself stays hidden
  // until the stand-in has arrived and the full-size image is ready to show;
  // the stand-in then fades away over it.
  const takesOff = launch !== null && launch.pieceId === pieceId && !reduceMotion;
  const [flight, setFlight] = useState<Flight | null>(null);
  const [arrived, setArrived] = useState(false);
  const [ready, setReady] = useState(false);
  const flying = present && takesOff && flight !== null;
  const landed = flying && arrived && ready;
  const aloft = flying && !landed;

  useIsomorphicLayoutEffect(() => {
    const frame = leadFrame.current;
    setFlight(takesOff && launch && frame ? planFlight(launch, frame.getBoundingClientRect()) : null);
    setArrived(false);
  }, [launch, takesOff]);

  // The stand-in's own styles are its landed state, so the animation only has
  // to say where it starts, and it ends on exactly what is already there.
  useIsomorphicLayoutEffect(() => {
    const img = standInImage.current;
    if (!flying || !flight || !img) return;
    if (typeof img.animate !== 'function') {
      setArrived(true);
      return;
    }
    const animation = img.animate(
      [
        {
          transform: `translate(${flight.x}px, ${flight.y}px) scale(${flight.scale})`,
          clipPath: flight.clipPath,
        },
        { transform: 'translate(0px, 0px) scale(1)', clipPath: 'inset(0% 0% 0% 0%)' },
      ],
      { duration: FLIGHT_MS, easing: FLIGHT_EASING, fill: 'both' }
    );
    animation.onfinish = () => setArrived(true);
    return () => animation.cancel();
  }, [flying, flight]);

  // The thumbnail leaves its tile for as long as the stand-in is in the air.
  useIsomorphicLayoutEffect(() => {
    if (!aloft || !launch) return;
    const { img } = launch;
    img.style.visibility = 'hidden';
    return () => {
      img.style.visibility = '';
    };
  }, [aloft, launch]);

  useEffect(() => {
    const view = scroller.current;
    if (!flying || !flight || !view) return;
    // Scrolling while the stand-in is up moves the landing spot; keep it there.
    const follow = () => {
      if (standIn.current) standIn.current.style.top = `${flight.frame.top - view.scrollTop}px`;
    };
    view.addEventListener('scroll', follow, { passive: true });
    // Never wait for the full-size image for ever.
    const giveUp = window.setTimeout(() => setReady(true), 4000);
    return () => {
      view.removeEventListener('scroll', follow);
      window.clearTimeout(giveUp);
    };
  }, [flying, flight]);

  // Once the real piece is showing underneath, the stand-in fades and goes.
  useEffect(() => {
    if (!landed) return;
    const done = window.setTimeout(() => setFlight(null), HANDOVER_MS + 60);
    return () => window.clearTimeout(done);
  }, [landed]);

  const [lead, ...rest] = ordered;
  const titleId = 'project-view-title';
  const relatedId = 'project-view-related';

  return (
    <motion.div
      ref={scroller}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabIndex={-1}
      className="fixed inset-0 z-[70] overflow-y-auto overscroll-contain bg-white text-neutral-900 outline-none"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: reduceMotion ? 0 : 0.22, ease: 'easeOut' }}
    >
      <div className="sticky top-0 z-10 border-b border-neutral-200 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-[1760px] items-center gap-4 px-3 text-[15px] min-[840px]:px-5">
          {/* From lg up the project's title stays on screen beside the work. */}
          <p className="min-w-0 truncate font-medium text-neutral-950 lg:hidden">{project.title}</p>
          <button
            type="button"
            onClick={onClose}
            className="-mr-2 ml-auto flex shrink-0 items-center gap-2 px-2 py-2 text-neutral-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-950"
          >
            Close
            <svg
              viewBox="0 0 12 12"
              className="h-3 w-3"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.25"
              aria-hidden="true"
            >
              <path d="M1 1l10 10M11 1L1 11" />
            </svg>
          </button>
        </div>
      </div>

      <motion.div
        key={`${project.id}:${pieceId}`}
        initial={{ opacity: 0, y: reduceMotion || takesOff ? 0 : 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: reduceMotion ? 0 : 0.45, ease: [0.2, 0.7, 0.2, 1] }}
      >
        <div className="mx-auto max-w-[1760px] px-3 min-[840px]:px-5 lg:grid lg:grid-cols-[minmax(0,21rem)_minmax(0,1fr)] lg:gap-x-12 xl:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] xl:gap-x-20">
          <div className="pt-3 min-[840px]:pt-5 lg:col-start-2 lg:row-start-1">
            <PieceFigure
              piece={lead}
              lead
              frameRef={leadFrame}
              held={aloft}
              onReady={() => setReady(true)}
            />
          </div>

          <aside className="py-10 lg:sticky lg:top-14 lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:self-start lg:py-5">
            <h2
              id={titleId}
              className="text-[length:clamp(2rem,3.4vw,3.25rem)] font-medium leading-[0.98] tracking-[-0.035em] text-neutral-950"
            >
              {project.title}
            </h2>
            {(project.discipline || project.year) && (
              <p className="mt-3 text-[15px] text-neutral-500">
                {[project.discipline, project.year].filter(Boolean).join(', ')}
              </p>
            )}
            {project.description && (
              <p className="mt-6 max-w-[52ch] whitespace-pre-line text-[15px] leading-relaxed text-neutral-700">
                {project.description}
              </p>
            )}
            <dl className="mt-6 space-y-1 text-[15px] leading-snug">
              <Fact label="Client" value={project.client} />
              {project.role && <Fact label="Role" value={project.role} />}
              {project.tools && project.tools.length > 0 && (
                <Fact label="Tools" value={project.tools.join(', ')} />
              )}
            </dl>
          </aside>

          {rest.length > 0 && (
            <div className="lg:col-start-2 lg:row-start-2">
              {rest.map((piece) => (
                <PieceFigure key={piece.id} piece={piece} />
              ))}
            </div>
          )}
        </div>

        {related.length > 0 && (
          <section className="mt-10 border-t border-neutral-200 lg:mt-16" aria-labelledby={relatedId}>
            <div className="mx-auto max-w-[1760px] px-3 pb-16 pt-8 min-[840px]:px-5 lg:pb-24">
              <h3 id={relatedId} className="text-xl font-medium tracking-[-0.02em] text-neutral-950">
                Related work
              </h3>
              <ul className="mt-5 grid grid-cols-2 gap-x-[6px] gap-y-6 min-[560px]:grid-cols-3 min-[840px]:gap-x-2 lg:grid-cols-6">
                {related.map((entry) => (
                  <li key={entry.project.id}>
                    <ArchiveTile
                      entry={entry}
                      sizes="(min-width: 1760px) 290px, (min-width: 1024px) 17vw, (min-width: 560px) 34vw, 50vw"
                      onOpen={(next) =>
                        onNavigate({ projectId: next.project.id, pieceId: next.piece.id })
                      }
                      label="none"
                      name={`${entry.project.title}, ${entry.client}`}
                      className={styles.square}
                    />
                    <p className="mt-2 text-[13px] leading-snug text-neutral-500">
                      <span className="block text-neutral-950">{entry.project.title}</span>
                      {entry.client}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        )}
      </motion.div>

      {flying &&
        flight &&
        launch &&
        createPortal(
          <div
            ref={standIn}
            aria-hidden="true"
            className="pointer-events-none fixed z-[80]"
            style={{
              ...flight.frame,
              opacity: landed ? 0 : 1,
              transition: `opacity ${HANDOVER_MS}ms linear`,
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- the file the thumbnail already has on screen; next/image would fetch another size */}
            <img
              ref={standInImage}
              src={launch.src}
              alt=""
              decoding="sync"
              draggable={false}
              className="block h-full w-full max-w-none"
              style={{ transformOrigin: '0 0' }}
            />
          </div>,
          document.body
        )}
    </motion.div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-4">
      <dt className="w-14 shrink-0 text-neutral-500">{label}</dt>
      <dd className="text-neutral-950">{value}</dd>
    </div>
  );
}

interface PieceFigureProps {
  piece: DesignPiece;
  /** The opening piece: loaded first, and a video starts by itself. */
  lead?: boolean;
  /** The box the piece is drawn in, for the opening transition to land on. */
  frameRef?: RefObject<HTMLDivElement>;
  /** Keep the piece out of sight while its stand-in is still in the air. */
  held?: boolean;
  /** Called once an image is loaded and decoded (or has failed). */
  onReady?: () => void;
}

/**
 * One piece at full size. It is as large as the column allows, but never
 * taller than the screen and never scaled past its own pixels.
 */
function PieceFigure({ piece, lead = false, frameRef, held = false, onReady }: PieceFigureProps) {
  const reduceMotion = useReducedMotion();
  const aspect = piece.width / piece.height;

  return (
    <figure
      className="mb-8 lg:mb-12"
      style={{ width: `min(100%, ${piece.width}px, calc((100dvh - 8rem) * ${aspect.toFixed(4)}))` }}
    >
      <div
        ref={frameRef}
        className="relative overflow-hidden ring-1 ring-black/[0.06]"
        style={{
          aspectRatio: `${piece.width} / ${piece.height}`,
          backgroundColor: piece.tone,
          visibility: held ? 'hidden' : undefined,
        }}
      >
        {piece.type === 'video' ? (
          <video
            className="absolute inset-0 h-full w-full"
            src={piece.src}
            poster={posterUrl(piece.poster, piece.width, piece.height)}
            controls
            playsInline
            loop
            muted
            autoPlay={lead && !reduceMotion}
            preload={lead ? 'auto' : 'metadata'}
            aria-label={piece.title}
          />
        ) : (
          <Image
            src={piece.src}
            alt={piece.title}
            fill
            priority={lead}
            sizes="(min-width: 1024px) 70vw, 100vw"
            className="object-contain"
            onLoad={(event) => {
              if (!onReady) return;
              // Loaded is not yet drawable: wait for the decode as well.
              const img = event.currentTarget;
              const decoded = typeof img.decode === 'function' ? img.decode() : Promise.resolve();
              decoded.catch(() => undefined).then(onReady);
            }}
            onError={onReady}
          />
        )}
      </div>
      <figcaption className="mt-2.5 flex justify-between gap-4 text-[13px] text-neutral-500">
        <span>{piece.title}</span>
        {piece.type === 'video' && piece.hasAudio && <span className="shrink-0">Has sound</span>}
      </figcaption>
    </figure>
  );
}

/** An optimised poster for a video, sized like the frame it sits in. */
function posterUrl(src: string, width: number, height: number): string {
  return getImageProps({ src, alt: '', width, height, quality: 80 }).props.src;
}

/**
 * Other projects worth seeing next: the same client first, then anything that
 * shares a capability. Each is represented by its cover piece.
 */
function relatedTo(project: DesignProject, limit = 6): PortfolioPiece[] {
  return designProjects
    .filter((other) => other.id !== project.id)
    .map((other) => {
      const shared = other.capabilities.filter((item) => project.capabilities.includes(item));
      const score = (other.client === project.client ? 2 : 0) + shared.length;
      return { other, score };
    })
    .sort((a, b) => b.score - a.score || (a.other.order ?? 999) - (b.other.order ?? 999))
    .slice(0, limit)
    .flatMap(({ other }) => {
      const cover =
        portfolioPieces.find(
          (entry) =>
            entry.project.id === other.id &&
            (entry.piece.src === other.cover.src ||
              (entry.piece.type === 'video' && entry.piece.poster === other.cover.poster))
        ) ?? portfolioPieces.find((entry) => entry.project.id === other.id);
      return cover ? [cover] : [];
    });
}
