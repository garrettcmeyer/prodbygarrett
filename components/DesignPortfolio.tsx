'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { archiveFilters, type ArchiveFilter } from '@/lib/designArchive';
import { getDesignProject, portfolioYears } from '@/lib/designProjects';
import ArchiveGrid from './designer/ArchiveGrid';
import type { OpenPiece } from './designer/ArchiveTile';
import { measureLaunch, type Launch } from './designer/launch';
import ProjectView, { type ProjectTarget } from './designer/ProjectView';

/**
 * An open project view adds one history entry, which carries what it shows
 * under this key. Back then closes the view instead of leaving the page, and
 * Forward (or a reload) brings it back.
 */
const HISTORY_KEY = 'designerProject';

function targetInHistory(state: unknown): ProjectTarget | null {
  const value = (state as Record<string, unknown> | null)?.[HISTORY_KEY] as
    | Partial<ProjectTarget>
    | undefined;
  if (typeof value?.projectId !== 'string' || typeof value.pieceId !== 'string') return null;
  // An entry left over from an older version of the page may name a project
  // that is gone.
  if (!getDesignProject(value.projectId)) return null;
  return { projectId: value.projectId, pieceId: value.pieceId };
}

const years =
  portfolioYears.from === portfolioYears.to
    ? String(portfolioYears.to)
    : `${portfolioYears.from}–${portfolioYears.to}`;

export default function DesignPortfolio() {
  const [filter, setFilter] = useState<ArchiveFilter>('all');
  const [labelled, setLabelled] = useState(false);
  const [target, setTarget] = useState<ProjectTarget | null>(null);

  // The edit page only exists while the site runs on this computer, so the
  // link to it does too. Every use of it below sits behind the same check of
  // NODE_ENV, which a production build resolves to false and removes.
  const [canEdit, setCanEdit] = useState(false);
  useEffect(() => {
    if (process.env.NODE_ENV === 'development') {
      setCanEdit(/^(localhost|127\.0\.0\.1|\[::1\]|.*\.localhost)$/.test(window.location.hostname));
    }
  }, []);
  // Where the opening transition starts from. Only a click on a thumbnail sets it.
  const [launch, setLaunch] = useState<Launch | null>(null);
  const origin = useRef<HTMLElement | null>(null);

  const openPiece = useCallback<OpenPiece>((entry, element) => {
    const next = { projectId: entry.project.id, pieceId: entry.piece.id };
    origin.current = element;
    // Never more than one entry for the view, so one step back always closes it.
    const alreadyOpen = targetInHistory(window.history.state) !== null;
    setLaunch(alreadyOpen ? null : measureLaunch(element, entry.piece));
    setTarget(next);
    if (alreadyOpen) {
      window.history.replaceState({ [HISTORY_KEY]: next }, '');
    } else {
      window.history.pushState({ [HISTORY_KEY]: next }, '');
    }
  }, []);

  // Moving to another project from the related work stays in the same entry.
  const showProject = useCallback((next: ProjectTarget) => {
    setLaunch(null);
    setTarget(next);
    window.history.replaceState({ [HISTORY_KEY]: next }, '');
  }, []);

  // What is open right now, readable without waiting for a render.
  const shown = useRef<ProjectTarget | null>(null);
  shown.current = target;

  const closeProject = useCallback(() => {
    // history.back() takes a moment to land. Without this, a second close in
    // that gap (Esc twice, say) would step back again and leave the page.
    if (!shown.current) return;
    shown.current = null;
    setLaunch(null);
    setTarget(null);
    if (targetInHistory(window.history.state)) window.history.back();
  }, []);

  useEffect(() => {
    // The view follows the history entry: open on one that carries a project,
    // closed on one that does not. That covers Back, Forward and a reload.
    const sync = () => {
      setLaunch(null);
      setTarget(targetInHistory(window.history.state));
    };
    sync();
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);

  // Hand focus back to the tile that opened the view.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !target) {
      origin.current?.focus({ preventScroll: true });
    }
    wasOpen.current = Boolean(target);
  }, [target]);

  return (
    <div className="min-h-screen bg-white pb-20 text-neutral-900">
      <header className="mx-auto max-w-[1760px] px-3 pt-10 min-[840px]:px-5 sm:pt-14 lg:pt-20">
        <div className="grid gap-x-8 gap-y-5 lg:grid-cols-12 lg:items-end">
          <h1 className="text-[length:clamp(2.75rem,8vw,8.25rem)] font-medium leading-[0.92] tracking-[-0.05em] text-neutral-950 lg:col-span-9">
            Selected work
          </h1>
          <p className="max-w-[36ch] text-[15px] leading-snug text-neutral-500 lg:col-span-3 lg:pb-3 xl:text-base xl:leading-snug">
            <span className="block text-neutral-950">
              Visual identities, campaigns, motion and album covers.
            </span>
            {years}
          </p>
        </div>

        <div className="mt-10 flex flex-wrap items-baseline gap-x-6 gap-y-2 border-t border-neutral-200 py-4 text-[15px] lg:mt-16">
          {/* On a phone the filters wrap, and the labels switch ends their last row. */}
          <div
            role="group"
            aria-label="Filter the archive"
            className="contents sm:flex sm:flex-wrap sm:gap-x-6 sm:gap-y-2"
          >
            {archiveFilters.map((option) => {
              const active = option.value === filter;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilter(option.value)}
                  className={`transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-neutral-950 ${
                    active
                      ? 'text-neutral-950 underline decoration-1 underline-offset-[6px]'
                      : 'text-neutral-400 hover:text-neutral-950'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          {process.env.NODE_ENV === 'development' && canEdit && (
            <Link
              href="/designer/edit"
              className="ml-auto text-neutral-400 transition-colors hover:text-neutral-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-neutral-950"
            >
              Edit
            </Link>
          )}

          {/* On a touch screen there is no hover, so this is how the labels are reached. */}
          <button
            type="button"
            onClick={() => setLabelled((value) => !value)}
            className={`${
              process.env.NODE_ENV === 'development' && canEdit ? '' : 'ml-auto '
            }text-neutral-400 transition-colors hover:text-neutral-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-neutral-950`}
          >
            {labelled ? 'Hide labels' : 'Show labels'}
          </button>
        </div>
      </header>

      <main>
        <ArchiveGrid
          filter={filter}
          labelled={labelled}
          motionPaused={target !== null}
          onOpen={openPiece}
        />
      </main>

      <ProjectView target={target} launch={launch} onClose={closeProject} onNavigate={showProject} />
    </div>
  );
}
