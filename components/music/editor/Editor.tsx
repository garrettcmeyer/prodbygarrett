'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { collectDropped, hasFiles } from '@/components/designer/editor/drop';
import { TextButton } from '@/components/designer/editor/fields';
import { messageOf } from '@/components/designer/editor/model';
import { byNewest, formatReleased, type MusicData, type MusicRelease } from '@/lib/musicSchema';
import { AUDIO_NAMES, AUDIO_TYPES, COVER_NAMES, COVER_TYPES, kindOf } from '@/lib/musicEditor/accepts';
import type { ReleasePatch, UploadDetails } from '@/lib/musicEditor/types';
import AddSheet, { type Picked } from './AddSheet';
import { loadData, uploadFile } from './client';
import styles from './editor.module.css';
import ReleaseForm, { sendingKey, type Sending } from './ReleaseForm';
import { Session, targetOf, type Edit } from './session';

function newestFirst(releases: MusicRelease[]): MusicRelease[] {
  return [...releases].sort(byNewest);
}

/** What a release still has no answer for, and anything about it that looks like a slip. */
function lacksOf(release: MusicRelease, all: MusicRelease[]): string[] {
  const lacks: string[] = [];
  if (!release.cover) lacks.push('no cover');
  if (!release.artist) lacks.push('no artist');
  if (!release.credits) lacks.push('no credits');
  if (!release.spotify && !release.appleMusic) lacks.push('no links');
  for (const [key, name] of [
    ['spotify', 'Spotify'],
    ['appleMusic', 'Apple Music'],
  ] as const) {
    const link = release[key];
    const twin = link ? all.find((other) => other.id !== release.id && other[key] === link) : undefined;
    if (twin) lacks.push(`same ${name} link as ${twin.title}`);
  }
  return lacks;
}

function sentence(parts: string[]): string {
  const text = parts.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function namesOf(files: File[]): string {
  const names = files.slice(0, 3).map((file) => file.name);
  return files.length > 3 ? `${names.join(', ')} and ${files.length - 3} more` : names.join(', ');
}

function releaseIdOf(op: Edit): string {
  return op.op === 'updateRelease' ? op.id : op.release;
}

/**
 * The change that would undo `op`, given the data as it is before `op` is
 * made. Nothing, if `op` would change nothing.
 */
function inverseOf(data: MusicData, op: Edit): Edit | null {
  const release = data.releases.find((item) => item.id === releaseIdOf(op));
  if (!release) return null;

  switch (op.op) {
    case 'updateRelease': {
      const back: ReleasePatch = {};
      let differs = false;
      for (const key of ['title', 'artist', 'credits', 'released'] as const) {
        const wanted = op.patch[key];
        if (wanted === undefined) continue;
        back[key] = release[key];
        if (wanted !== release[key]) differs = true;
      }
      for (const key of ['spotify', 'appleMusic'] as const) {
        const wanted = op.patch[key];
        if (wanted === undefined) continue;
        back[key] = release[key] ?? null;
        if ((wanted || null) !== (release[key] ?? null)) differs = true;
      }
      if (op.patch.featured !== undefined) {
        back.featured = release.featured === true;
        if (op.patch.featured !== back.featured) differs = true;
      }
      return differs ? { op: 'updateRelease', id: op.id, patch: back } : null;
    }
    case 'updateTrack': {
      const track = release.tracks.find((item) => item.id === op.track);
      if (!track || op.patch.title === undefined || op.patch.title === track.title) return null;
      return { ...op, patch: { title: track.title } };
    }
    case 'cut': {
      const track = release.tracks.find((item) => item.id === op.track);
      if (!track || (track.start === op.start && track.end === op.end)) return null;
      return { ...op, start: track.start, end: track.end };
    }
    case 'orderTracks': {
      const before = release.tracks.map((track) => track.id);
      if (before.join(' ') === op.tracks.join(' ')) return null;
      return { ...op, tracks: before };
    }
  }
}

/** One thing done here that can be taken back. */
interface Step {
  /** What was changed. Typing in the same field keeps adding to the same step. */
  key: string;
  at: number;
  undo: Edit;
  redo: Edit;
}

/** How long a pause in typing starts a new step, in milliseconds. */
const SAME_STEP = 3000;

/**
 * The music edit page. It reads lib/musicData.json through the route beside
 * it, and everything done here is written back to that file, to public/music
 * and to music-masters on this computer. Nothing reaches the live site until
 * it is committed and pushed.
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
      <h1 className="text-[17px] font-medium">Edit music</h1>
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
  const sorted = useMemo(() => newestFirst(data.releases), [data.releases]);

  const [openId, setOpenId] = useState<string | null>(() => newestFirst(data.releases)[0]?.id ?? null);
  const open = openId ? (data.releases.find((release) => release.id === openId) ?? null) : null;

  const [picked, setPicked] = useState<Picked[] | null>(null);
  const [dropping, setDropping] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** The last thing taken off, which can still be put back. */
  const [removed, setRemoved] = useState<{ text: string; from: string } | null>(null);
  const [notes, setNotes] = useState<{ releaseId: string; lines: string[] } | null>(null);
  const [sending, setSending] = useState<Record<string, Sending>>({});
  const [barHeight, setBarHeight] = useState(52);

  // The handlers below outlive a render, so they read these through refs.
  const openNow = useRef(open);
  openNow.current = open;
  const sheetOpen = useRef(false);
  sheetOpen.current = picked !== null;

  const choose = (id: string) => {
    session.flush();
    setOpenId(id);
    window.scrollTo({ top: 0 });
  };

  // -------------------------------------------------------------------------
  // Changes, with a way back
  // -------------------------------------------------------------------------

  const [history, setHistory] = useState<{ past: Step[]; future: Step[] }>({ past: [], future: [] });

  // Steps are forgotten when files come or go: a step back could otherwise
  // ask for a stretch of a song that has since been replaced.
  const forget = useCallback(() => setHistory({ past: [], future: [] }), []);

  /** Make a change. `hold` waits for a pause before saving; `merge` adds it to the step before. */
  const edit = (op: Edit, { hold = false, merge = false } = {}) => {
    const back = inverseOf(session.getView().data, op);
    if (!back) return;
    const fields = op.op === 'updateRelease' || op.op === 'updateTrack' ? Object.keys(op.patch).sort().join(',') : '';
    const key = `${targetOf(op)} ${fields}`;
    const now = Date.now();
    setHistory((steps) => {
      const last = steps.past[steps.past.length - 1];
      if (merge && last && last.key === key && now - last.at < SAME_STEP) {
        return { past: [...steps.past.slice(0, -1), { ...last, at: now, redo: op }], future: [] };
      }
      return { past: [...steps.past.slice(-99), { key, at: now, undo: back, redo: op }], future: [] };
    });
    setNotice(null);
    session.send(op, hold);
  };

  const undo = () => {
    const step = history.past[history.past.length - 1];
    if (!step) return;
    setHistory((steps) => ({ past: steps.past.slice(0, -1), future: [...steps.future, step] }));
    session.send(step.undo);
    // Show the release it happened on, so the step back can be seen.
    setOpenId(releaseIdOf(step.undo));
  };

  const redo = () => {
    const step = history.future[history.future.length - 1];
    if (!step) return;
    setHistory((steps) => ({ past: [...steps.past, step], future: steps.future.slice(0, -1) }));
    session.send(step.redo);
    setOpenId(releaseIdOf(step.redo));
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
    const timer = window.setTimeout(() => setNotice(null), 15_000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // -------------------------------------------------------------------------
  // Adding files
  // -------------------------------------------------------------------------

  /** Files sent from the form go one at a time, in the order they were chosen. */
  const queue = useRef<Promise<void>>(Promise.resolve());

  const sendFile = useCallback(
    (key: string, file: File, details: UploadDetails) => {
      const say = (state: Sending | null) =>
        setSending((all) => {
          const next = { ...all };
          if (state) next[key] = state;
          else delete next[key];
          return next;
        });
      say({ text: `${file.name}: waiting its turn` });
      queue.current = queue.current.then(async () => {
        say({ text: `${file.name}: sending` });
        try {
          const result = await uploadFile(file, details, (sent) =>
            say({
              text: sent >= 1 ? `${file.name}: working on it` : `${file.name}: sending, ${Math.round(sent * 100)}%`,
            })
          ).done;
          session.adopt(result.data, result.revision);
          forget();
          setNotes(result.notes.length > 0 ? { releaseId: result.releaseId, lines: result.notes } : null);
          say(null);
        } catch (error) {
          say({ text: `${file.name} was not added. ${messageOf(error)}`, failed: true });
        }
      });
    },
    [session, forget]
  );

  const nextKey = useRef(1);
  const input = useRef<HTMLInputElement>(null);

  const addFiles = useCallback(
    (files: File[]) => {
      const usable = files
        .filter((file) => !file.name.startsWith('.'))
        // A numbered series arrives in order, whatever order it was selected in.
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
      const refused = usable.filter((file) => kindOf(file.name) === null);
      const fresh = usable.flatMap((file): Picked[] => {
        const kind = kindOf(file.name);
        return kind ? [{ key: nextKey.current++, file, kind }] : [];
      });
      const images = fresh.filter((item) => item.kind === 'cover');
      const said: string[] = [];
      if (refused.length > 0) {
        said.push(`${namesOf(refused)} cannot be added. Songs can be ${AUDIO_NAMES}, and covers ${COVER_NAMES}.`);
      }

      if (sheetOpen.current || fresh.some((item) => item.kind === 'audio')) {
        // Songs are asked about before they are sent. An image goes along as the cover.
        if (fresh.length > 0) setPicked((all) => [...(all ?? []), ...fresh]);
      } else if (images.length > 0) {
        // An image on its own is the cover of the release that is open.
        const target = openNow.current;
        if (!target) {
          said.push('Open a release first, then drop its cover on the page.');
        } else {
          const [image] = images;
          sendFile(sendingKey.cover(target.id), image.file, { name: image.file.name, as: 'cover', release: target.id });
          if (images.length > 1) said.push('A release has one cover, so only the first image was used.');
        }
      }
      if (said.length > 0) setNotice(said.join(' '));
    },
    [sendFile]
  );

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

  const closeSheet = (releaseId: string | null, lines: string[]) => {
    setPicked(null);
    if (releaseId) {
      setOpenId(releaseId);
      forget();
      window.scrollTo({ top: 0 });
    }
    setNotes(releaseId && lines.length > 0 ? { releaseId, lines } : null);
  };

  // -------------------------------------------------------------------------
  // Taking work off, and putting it back
  // -------------------------------------------------------------------------

  const removeRelease = (release: MusicRelease) => {
    const at = sorted.findIndex((item) => item.id === release.id);
    const next = sorted[at + 1] ?? sorted[at - 1] ?? null;
    setOpenId(next?.id ?? null);
    setNotice(null);
    session.act({ op: 'removeRelease', id: release.id }).then(
      (result) => {
        forget();
        if (result.removedTo) {
          setRemoved({
            text: `${release.title} is off the site. Its files are in removed-music/${result.removedTo}.`,
            from: result.removedTo,
          });
        }
      },
      () => setOpenId(release.id) // The reason is shown where saving is reported.
    );
  };

  const removeTrack = (release: MusicRelease, trackId: string) => {
    const title = release.tracks.find((track) => track.id === trackId)?.title ?? 'The track';
    setNotice(null);
    session.act({ op: 'removeTrack', release: release.id, track: trackId }).then(
      (result) => {
        forget();
        if (result.removedTo) {
          setRemoved({
            text: `${title} is off ${release.title}. Its files are in removed-music/${result.removedTo}.`,
            from: result.removedTo,
          });
        }
      },
      () => undefined
    );
  };

  const putBack = (from: string) => {
    const before = new Set(data.releases.map((release) => release.id));
    setRemoved(null);
    session.act({ op: 'restore', from }).then(
      (result) => {
        forget();
        setNotice('It is back on the site.');
        const returned = result.data.releases.find((release) => !before.has(release.id));
        if (returned) setOpenId(returned.id);
      },
      () => undefined
    );
  };

  // -------------------------------------------------------------------------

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

  const listTop = 64 + barHeight + 20;
  const line = 'border-t border-neutral-200 px-5 py-2.5 text-[15px] leading-snug';

  return (
    <div className="min-h-screen bg-white text-neutral-950">
      <div ref={bar} className="sticky top-16 z-40 border-b border-neutral-200 bg-white">
        <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1.5 px-5 py-3 text-[15px] leading-snug">
          <h1 className="text-[17px] font-medium tracking-[-0.01em]">Edit music</h1>

          <div className="flex items-baseline gap-x-4">
            <TextButton onClick={undo} disabled={history.past.length === 0}>
              Undo
            </TextButton>
            <TextButton onClick={redo} disabled={history.future.length === 0}>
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
            href="/producer"
            onClick={() => session.flush()}
            className="text-neutral-500 underline decoration-1 underline-offset-[5px] hover:text-neutral-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-neutral-950"
          >
            View the page
          </Link>
        </div>

        {view.error && (
          <p role="alert" className={`${line} whitespace-pre-line text-red-700`}>
            Not saved. {view.error} <TextButton onClick={() => session.clearError()}>Dismiss</TextButton>
          </p>
        )}
        {removed && (
          <p className={`${line} flex flex-wrap gap-x-5 gap-y-1 text-neutral-950`}>
            <span>{removed.text}</span>
            <TextButton strong onClick={() => putBack(removed.from)}>
              Put it back
            </TextButton>
            <TextButton onClick={() => setRemoved(null)}>Dismiss</TextButton>
          </p>
        )}
        {!tools && (
          <p className={`${line} text-neutral-950`}>
            Songs and covers cannot be added, and previews cannot be moved, because ffmpeg was not found on this
            Mac. It is what measures and cuts them. Install it with <code>brew install ffmpeg</code>, then reload
            this page. Titles, credits, dates and links can be edited without it.
          </p>
        )}
      </div>

      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept={[...AUDIO_TYPES, ...COVER_TYPES].join(',')}
        onChange={(event) => {
          addFiles(Array.from(event.target.files ?? []));
          event.target.value = '';
        }}
      />

      <div className="flex flex-col gap-8 px-5 pb-24 pt-5 lg:flex-row lg:items-start lg:gap-8">
        {/* Beside the form on a wide window, where it stays put and scrolls on
            its own. Above the form on a narrow one, as a short box. */}
        <nav
          aria-label="Releases"
          className="max-h-[264px] shrink-0 overflow-y-auto overscroll-contain border-b border-neutral-200 pb-4 lg:sticky lg:top-[var(--list-top)] lg:max-h-[calc(100vh-var(--list-top))] lg:w-[300px] lg:border-b-0 lg:pb-6"
          style={{ '--list-top': `${listTop}px` } as CSSProperties}
        >
          {sorted.length === 0 ? (
            <p className="text-[15px] leading-snug text-neutral-500">No releases yet.</p>
          ) : (
            <ul role="list">
              {sorted.map((release) => {
                const lacks = lacksOf(release, data.releases);
                return (
                  <li key={release.id}>
                    <button
                      type="button"
                      className={styles.pick}
                      aria-current={release.id === openId ? 'true' : undefined}
                      onClick={() => choose(release.id)}
                    >
                      <span className={styles.thumb} style={{ '--tone': release.cover?.tone } as CSSProperties}>
                        {release.cover && (
                          <Image src={release.cover.src} alt="" fill sizes="48px" className="object-cover" />
                        )}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-[15px] leading-snug text-neutral-950">{release.title}</span>
                        <span className="block truncate text-[13px] leading-snug text-neutral-500">
                          {[release.artist, formatReleased(release.released)].filter(Boolean).join(', ')}
                        </span>
                        {lacks.length > 0 && (
                          <span className="block text-[13px] leading-snug text-neutral-950">{sentence(lacks)}</span>
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          <div className="mt-6 space-y-2 px-2 text-[13px] leading-snug text-neutral-500">
            <p>
              Drop a song anywhere on this page to add it, with its cover if you have one. An image on its own
              becomes the cover of the release that is open.
            </p>
            <p>
              This page only exists while the site runs on this Mac. What you do here is written to
              lib/musicData.json and public/music straight away, and the live site changes when those are
              committed and pushed. Whole songs are kept in music-masters, which the site never serves.
            </p>
          </div>
        </nav>

        <main className="min-w-0 flex-1">
          {picked ? (
            <AddSheet
              picked={picked}
              open={open}
              onLeaveOut={(key) => setPicked((all) => (all ? all.filter((item) => item.key !== key) : all))}
              onAdded={(result) => session.adopt(result.data, result.revision)}
              onClose={closeSheet}
            />
          ) : open ? (
            <ReleaseForm
              key={open.id}
              release={open}
              all={data.releases}
              tools={tools}
              notes={notes?.releaseId === open.id ? notes.lines : []}
              onDismissNotes={() => setNotes(null)}
              onRelease={(patch) => edit({ op: 'updateRelease', id: open.id, patch }, { hold: true, merge: true })}
              onTrack={(track, patch) =>
                edit({ op: 'updateTrack', release: open.id, track, patch }, { hold: true, merge: true })
              }
              onCut={(track, start, end, nudge) =>
                edit({ op: 'cut', release: open.id, track, start, end }, { hold: nudge, merge: nudge })
              }
              onOrder={(tracks) => edit({ op: 'orderTracks', release: open.id, tracks })}
              onDone={() => session.flush()}
              onCover={(file) =>
                sendFile(sendingKey.cover(open.id), file, { name: file.name, as: 'cover', release: open.id })
              }
              onAudio={(track, file) =>
                sendFile(sendingKey.audio(open.id, track), file, {
                  name: file.name,
                  as: 'audio',
                  release: open.id,
                  track,
                })
              }
              onTracks={(files) =>
                files.forEach((file) =>
                  sendFile(sendingKey.tracks(open.id), file, { name: file.name, as: 'track', release: open.id })
                )
              }
              sending={sending}
              onRemoveTrack={(track) => removeTrack(open, track)}
              onRemoveRelease={() => removeRelease(open)}
            />
          ) : (
            <p className="text-[15px] leading-snug text-neutral-500">
              {sorted.length === 0 ? 'Drop a song on this page to add the first release.' : 'Choose a release.'}
            </p>
          )}
        </main>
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
