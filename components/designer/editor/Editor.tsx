'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ARCHIVE_BREAKPOINTS, packArchive, type TileShape } from '@/lib/archiveLayout';
import { featureRows, santaCruzFeature, type ArchiveEntry } from '@/lib/designArchive';
import { IMAGE_TYPES, kindOf, VIDEO_TYPES } from '@/lib/designEditor/accepts';
import type { PiecePatch, ProjectPatch } from '@/lib/designEditor/types';
import AddSheet, { type Picked } from './AddSheet';
import Board, { type BoardTile } from './Board';
import { loadData } from './client';
import { TextButton } from './fields';
import { collectDropped, hasFiles } from './drop';
import { archiveOf, locate, messageOf, moveBeside, moveBy, reshape, type Step, type Tile } from './model';
import Panel from './Panel';
import { Session } from './session';

const COLUMN_CHOICES = ARCHIVE_BREAKPOINTS.map((breakpoint) => breakpoint.cols);

/** Narrow layouts are shown at about the width of the screens that get them. */
const BOARD_WIDTH: Record<number, number> = { 2: 430, 3: 700, 4: 980 };

/** Which screens get a given number of columns, in words. */
function screensFor(cols: number): string {
  const index = ARCHIVE_BREAKPOINTS.findIndex((breakpoint) => breakpoint.cols === cols);
  const from = ARCHIVE_BREAKPOINTS[index]?.minWidth ?? 0;
  const next = ARCHIVE_BREAKPOINTS[index + 1];
  if (!next) return `screens ${from}px and wider`;
  if (from === 0) return `phones, under ${next.minWidth}px`;
  return `screens ${from} to ${next.minWidth - 1}px wide`;
}

/** The column count the public page uses at this window's width. */
function columnsHere(): number {
  const width = typeof window === 'undefined' ? 1440 : window.innerWidth;
  let cols: number = ARCHIVE_BREAKPOINTS[0].cols;
  for (const breakpoint of ARCHIVE_BREAKPOINTS) {
    if (width >= breakpoint.minWidth) cols = breakpoint.cols;
  }
  return cols;
}

function toEntries(tiles: Tile[]): ArchiveEntry[] {
  return tiles.map((tile) => (tile.shape === 'square' ? { id: tile.id } : { id: tile.id, shape: tile.shape }));
}

function sameTiles(a: Tile[], b: Tile[]): boolean {
  return a.length === b.length && a.every((tile, index) => tile.id === b[index].id && tile.shape === b[index].shape);
}

/**
 * The edit page. It reads lib/designData.json through the route beside it,
 * and everything done here is written back to that file and to public/designs
 * on this computer. Nothing reaches the live site until it is committed and
 * pushed.
 */
export default function Editor() {
  const [session, setSession] = useState<Session | null>(null);
  const [tools, setTools] = useState(true);
  const [failure, setFailure] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setFailure(null);
    loadData().then(
      (loaded) => {
        if (!live) return;
        setSession(new Session(loaded.data, loaded.revision));
        setTools(loaded.tools);
      },
      (error) => {
        if (live) setFailure(messageOf(error));
      }
    );
    return () => {
      live = false;
    };
  }, [attempt]);

  if (session) return <Workspace session={session} tools={tools} />;

  return (
    <div className="px-5 py-10 text-[15px] leading-snug text-neutral-950">
      <h1 className="text-[17px] font-medium">Edit designs</h1>
      {failure ? (
        <>
          <p className="mt-3 max-w-[70ch] whitespace-pre-line text-red-700">{failure}</p>
          <p className="mt-3">
            <TextButton strong onClick={() => setAttempt((count) => count + 1)}>
              Try again
            </TextButton>
          </p>
        </>
      ) : (
        <p className="mt-3 text-neutral-500">Reading the data</p>
      )}
    </div>
  );
}

function Workspace({ session, tools }: { session: Session; tools: boolean }) {
  const view = useSyncExternalStore(session.subscribe, session.getView, session.getView);
  const { data } = view;

  const located = useMemo(() => locate(data), [data]);
  const tiles = useMemo(() => archiveOf(data), [data]);

  const [cols, setCols] = useState<number>(columnsHere);
  const [pieceId, setPieceId] = useState<string | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [picked, setPicked] = useState<Picked[] | null>(null);
  const [dropping, setDropping] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [barHeight, setBarHeight] = useState(52);
  /** The order being tried out while a tile is carried. */
  const [preview, setPreview] = useState<Tile[] | null>(null);
  const shown = preview ?? tiles;

  // -------------------------------------------------------------------------
  // The grid
  // -------------------------------------------------------------------------

  const layout = useMemo(
    () =>
      packArchive(
        shown.map((tile) => ({
          id: tile.id,
          shape: tile.shape,
          flexible: Boolean(located.get(tile.id)?.piece.mat),
        })),
        cols,
        { featureRows }
      ),
    [shown, located, cols]
  );

  const boardTiles: BoardTile[] = useMemo(
    () =>
      shown.flatMap((tile, index) => {
        const found = located.get(tile.id);
        return found ? [{ id: tile.id, located: found, placement: layout.placements[index] }] : [];
      }),
    [shown, located, layout]
  );

  // -------------------------------------------------------------------------
  // Selection
  // -------------------------------------------------------------------------

  const selected = pieceId ? (located.get(pieceId) ?? null) : null;
  const project =
    selected?.project ?? (projectId ? (data.projects.find((item) => item.id === projectId) ?? null) : null);

  const selectPiece = (id: string) => {
    setPieceId(id);
    const found = located.get(id);
    if (found) setProjectId(found.project.id);
  };

  const selectedPlacement = pieceId ? layout.placements.find((placement) => placement.id === pieceId) : undefined;
  const selectedTile = pieceId ? tiles.find((tile) => tile.id === pieceId) : undefined;
  const placeKey = selectedPlacement
    ? `${cols}/${selectedPlacement.col}/${selectedPlacement.row}/${selectedPlacement.c}/${selectedPlacement.r}`
    : '';

  // Keep the chosen tile in view when it is chosen from the panel or moves.
  // The wait lets the grid finish sliding tiles into their new places.
  useEffect(() => {
    if (!pieceId || !placeKey) return;
    const timer = window.setTimeout(() => {
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      document
        .querySelector<HTMLElement>(`[data-tile-id="${CSS.escape(pieceId)}"]`)
        ?.scrollIntoView({ block: 'nearest', behavior: still ? 'auto' : 'smooth' });
    }, 340);
    return () => window.clearTimeout(timer);
  }, [pieceId, placeKey]);

  // -------------------------------------------------------------------------
  // Arranging, with a way back
  // -------------------------------------------------------------------------

  const [history, setHistory] = useState<{ past: Tile[][]; future: Tile[][] }>({ past: [], future: [] });

  // Steps back only make sense while the same pieces are on the page.
  const idKey = useMemo(
    () =>
      tiles
        .map((tile) => tile.id)
        .sort()
        .join(' '),
    [tiles]
  );
  const [historyFor, setHistoryFor] = useState(idKey);
  if (historyFor !== idKey) {
    setHistoryFor(idKey);
    setHistory({ past: [], future: [] });
  }

  const arrange = (next: Tile[]) => {
    if (sameTiles(next, tiles)) return;
    setHistory((steps) => ({ past: [...steps.past.slice(-49), tiles], future: [] }));
    setNotice(null);
    session.arrange(toEntries(next));
  };

  // A step that would change nothing is skipped: one is left behind when an
  // arrangement could not be saved and the grid went back to how it was.
  const lastDifferent = (list: Tile[][]) => {
    for (let index = list.length - 1; index >= 0; index--) {
      if (!sameTiles(list[index], tiles)) return index;
    }
    return -1;
  };
  const undoIndex = lastDifferent(history.past);
  const redoIndex = lastDifferent(history.future);

  const undo = () => {
    if (undoIndex === -1) return;
    const previous = history.past[undoIndex];
    setHistory((steps) => ({ past: steps.past.slice(0, undoIndex), future: [...steps.future, tiles] }));
    session.arrange(toEntries(previous));
  };

  const redo = () => {
    if (redoIndex === -1) return;
    const next = history.future[redoIndex];
    setHistory((steps) => ({ past: [...steps.past, tiles], future: steps.future.slice(0, redoIndex) }));
    session.arrange(toEntries(next));
  };

  const steps = useRef({ undo, redo });
  steps.current = { undo, redo };

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== 'z') return;
      const target = event.target as HTMLElement | null;
      // In a text field the same keys belong to the field.
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      event.preventDefault();
      if (event.shiftKey) steps.current.redo();
      else steps.current.undo();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  // -------------------------------------------------------------------------
  // Saving around the edges: leaving the page, and coming back to it
  // -------------------------------------------------------------------------

  useEffect(() => {
    const leave = () => session.flush();
    const seen = () => {
      if (document.visibilityState === 'visible') void session.refresh();
      else session.flush();
    };
    window.addEventListener('pagehide', leave);
    document.addEventListener('visibilitychange', seen);
    return () => {
      window.removeEventListener('pagehide', leave);
      document.removeEventListener('visibilitychange', seen);
      session.flush();
    };
  }, [session]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 12_000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // -------------------------------------------------------------------------
  // Adding files
  // -------------------------------------------------------------------------

  const nextKey = useRef(1);
  const input = useRef<HTMLInputElement>(null);

  const addFiles = useCallback((files: File[]) => {
    const fresh = files
      .filter((file) => !file.name.startsWith('.'))
      // A numbered series arrives in order, whatever order it was selected in.
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
      .map((file): Picked => {
        const kind = kindOf(file.name);
        return {
          key: nextKey.current++,
          file,
          kind,
          url: kind === 'image' ? URL.createObjectURL(file) : null,
        };
      });
    if (fresh.length > 0) setPicked((all) => [...(all ?? []), ...fresh]);
  }, []);

  useEffect(() => {
    if (!tools) return;
    let depth = 0;
    const enter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth += 1;
      setDropping(true);
    };
    const over = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    };
    const leave = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDropping(false);
    };
    const drop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setDropping(false);
      if (event.dataTransfer) void collectDropped(event.dataTransfer).then(addFiles);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, [tools, addFiles]);

  const closeSheet = (firstPieceId: string | null) => {
    picked?.forEach((item) => {
      if (item.url) URL.revokeObjectURL(item.url);
    });
    setPicked(null);
    if (firstPieceId) {
      setPieceId(firstPieceId);
      const found = session.getView().data.projects.find((item) =>
        item.pieces.some((piece) => piece.id === firstPieceId)
      );
      if (found) setProjectId(found.id);
    }
  };

  // -------------------------------------------------------------------------
  // Taking work off
  // -------------------------------------------------------------------------

  const movedNote = (moved: string[] | undefined) =>
    !moved || moved.length === 0
      ? 'No files were moved.'
      : `${moved.length === 1 ? 'Its file is' : `Its ${moved.length} files are`} in the removed-designs folder.`;

  const removePiece = (id: string) => {
    const title = located.get(id)?.piece.title ?? 'The piece';
    setPieceId(null);
    session.remove({ op: 'removePiece', id }).then(
      (result) => setNotice(`${title} is off the site. ${movedNote(result.moved)}`),
      () => undefined // The reason is shown where saving is reported.
    );
  };

  const removeProject = (id: string) => {
    const title = data.projects.find((item) => item.id === id)?.title ?? 'The project';
    setPieceId(null);
    setProjectId(null);
    session.remove({ op: 'removeProject', id }).then(
      (result) => setNotice(`${title} is off the site. ${movedNote(result.moved)}`),
      () => undefined
    );
  };

  // -------------------------------------------------------------------------

  // The column beside the grid scrolls on its own. Whenever it shows something
  // else, start that from the top.
  const aside = useRef<HTMLElement>(null);
  const sheetOpen = picked !== null;
  useEffect(() => {
    if (aside.current) aside.current.scrollTop = 0;
  }, [pieceId, projectId, sheetOpen]);

  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = bar.current;
    if (!node) return;
    const measure = () => setBarHeight(Math.round(node.getBoundingClientRect().height));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const saving = view.error
    ? null
    : view.unreachable
      ? 'The site on this Mac is not answering. Trying again.'
      : view.unsaved > 0
        ? 'Saving'
        : (notice ?? (view.savedOnce ? 'Saved' : 'Changes save as you make them'));

  const asideTop = 64 + barHeight + 20;

  return (
    <div className="min-h-screen bg-white text-neutral-950">
      <div ref={bar} className="sticky top-16 z-40 border-b border-neutral-200 bg-white">
        <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1.5 px-5 py-3 text-[15px] leading-snug">
          <h1 className="text-[17px] font-medium tracking-[-0.01em]">Edit designs</h1>

          <div role="group" aria-label="Columns" className="flex items-baseline gap-x-3">
            <span className="text-neutral-500">Columns</span>
            {COLUMN_CHOICES.map((count) => (
              <button
                key={count}
                type="button"
                aria-pressed={count === cols}
                onClick={() => setCols(count)}
                className={`focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-neutral-950 ${
                  count === cols
                    ? 'text-neutral-950 underline decoration-1 underline-offset-[5px]'
                    : 'text-neutral-400 hover:text-neutral-950'
                }`}
              >
                {count}
              </button>
            ))}
            <span className="text-[13px] text-neutral-500">{screensFor(cols)}</span>
          </div>

          <div className="flex items-baseline gap-x-4">
            <TextButton onClick={undo} disabled={undoIndex === -1}>
              Undo
            </TextButton>
            <TextButton onClick={redo} disabled={redoIndex === -1}>
              Redo
            </TextButton>
          </div>

          <p role="status" className="ml-auto text-[13px] text-neutral-500">
            {saving}
          </p>

          <TextButton strong onClick={() => input.current?.click()} disabled={!tools}>
            Add files
          </TextButton>
          <Link
            href="/designer"
            onClick={() => session.flush()}
            className="text-neutral-500 underline decoration-1 underline-offset-[5px] hover:text-neutral-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-neutral-950"
          >
            View the page
          </Link>
        </div>

        {view.error && (
          <p role="alert" className="whitespace-pre-line border-t border-neutral-200 px-5 py-2.5 text-[15px] leading-snug text-red-700">
            Not saved. {view.error}{' '}
            <TextButton onClick={() => session.clearError()}>Dismiss</TextButton>
          </p>
        )}
        {!tools && (
          <p className="border-t border-neutral-200 px-5 py-2.5 text-[15px] leading-snug text-neutral-950">
            Files cannot be added yet, because ffmpeg was not found on this Mac. It is what measures images and
            converts video. Install it with <code>brew install ffmpeg</code>, then reload this page. Arranging and
            editing work without it.
          </p>
        )}
      </div>

      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept={[...IMAGE_TYPES, ...VIDEO_TYPES].join(',')}
        onChange={(event) => {
          addFiles(Array.from(event.target.files ?? []));
          event.target.value = '';
        }}
      />

      <div className="flex flex-col gap-8 px-5 pb-24 pt-5 lg:flex-row lg:items-start lg:gap-7">
        <main className="min-w-0 flex-1" aria-label="The archive grid">
          <Board
            tiles={boardTiles}
            cols={layout.cols}
            featureRow={layout.featureRow}
            featureName={santaCruzFeature.client}
            onOpenFeature={() => {
              setPieceId(null);
              setProjectId(santaCruzFeature.projectId);
            }}
            selectedId={pieceId}
            onSelect={selectPiece}
            onPreview={(move) =>
              setPreview(move ? moveBeside(tiles, move.id, move.targetId, move.side) : null)
            }
            onDrop={(id, move) => {
              if (move) arrange(moveBeside(tiles, move.id, move.targetId, move.side));
              setPreview(null);
              selectPiece(id);
            }}
            maxWidth={BOARD_WIDTH[cols]}
          />
        </main>

        <aside
          ref={aside}
          aria-label={picked ? 'Add files' : 'Details'}
          className="shrink-0 lg:sticky lg:w-[372px] lg:overflow-y-auto lg:overscroll-contain lg:pb-6 lg:pr-3"
          style={{ top: asideTop, maxHeight: `calc(100vh - ${asideTop}px)` }}
        >
          {picked ? (
            <AddSheet
              data={data}
              picked={picked}
              suggestedProjectId={project?.id ?? null}
              onLeaveOut={(key) =>
                setPicked((all) => {
                  const gone = all?.find((item) => item.key === key);
                  if (gone?.url) URL.revokeObjectURL(gone.url);
                  return all ? all.filter((item) => item.key !== key) : all;
                })
              }
              onPickMore={() => input.current?.click()}
              onAdded={(result) => session.adopt(result.data, result.revision)}
              onClose={closeSheet}
            />
          ) : (
            <>
              <Panel
                data={data}
                project={project}
                selected={selected}
                shape={
                  selectedTile && selectedPlacement
                    ? { wanted: selectedTile.shape, shown: selectedPlacement.shape }
                    : null
                }
                onSelectProject={(id) => {
                  setPieceId(null);
                  setProjectId(id);
                }}
                onSelectPiece={selectPiece}
                onPiece={(id: string, patch: PiecePatch, now?: boolean) => {
                  setNotice(null);
                  session.patchPiece(id, patch, now);
                }}
                onProject={(id: string, patch: ProjectPatch, now?: boolean) => {
                  setNotice(null);
                  session.patchProject(id, patch, now);
                }}
                onDone={() => session.flush()}
                onShape={(id: string, shape: TileShape) => arrange(reshape(tiles, id, shape))}
                onStep={(id: string, step: Step) => arrange(moveBy(tiles, id, step))}
                onRemovePiece={removePiece}
                onRemoveProject={removeProject}
                onAddTo={(id) => {
                  setPieceId(null);
                  setProjectId(id);
                  input.current?.click();
                }}
              />
              {!project && (
                <div className="mt-8 space-y-2 text-[13px] leading-snug text-neutral-500">
                  <p>
                    Drop images or videos anywhere on this page to add them. Drag a tile to move it. The order
                    is the same under every filter.
                  </p>
                  <p>
                    This page only exists while the site runs on this Mac. What you do here is written to
                    lib/designData.json and public/designs straight away, and the live site changes when those
                    are committed and pushed.
                  </p>
                </div>
              )}
            </>
          )}
        </aside>
      </div>

      {dropping && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-[70] flex items-center justify-center bg-white/90 outline outline-2 -outline-offset-[10px] outline-neutral-950"
        >
          <p className="text-[length:clamp(2rem,5vw,4rem)] font-medium tracking-[-0.04em] text-neutral-950">
            Drop to add
          </p>
        </div>
      )}
    </div>
  );
}
