'use client';

import { useEffect, useRef, useState } from 'react';
import { archiveFilters } from '@/lib/designArchive';
import type { Capability } from '@/lib/designProjects';
import { titleFromFileName, type DesignData } from '@/lib/designSchema';
import { ACCEPTED_NAMES, endingOf } from '@/lib/designEditor/accepts';
import type { UploadDetails, UploadResult } from '@/lib/designEditor/types';
import { uploadFile } from './client';
import { Checks, TextButton, TextField } from './fields';
import { formatBytes, messageOf } from './model';

/** A file waiting to be added. */
export interface Picked {
  key: number;
  file: File;
  kind: 'image' | 'video' | null;
  /** A local address for showing an image before it is sent. */
  url: string | null;
}

type Progress =
  | { state: 'ready' }
  | { state: 'sending'; sent: number }
  | { state: 'working' }
  | { state: 'done'; notes: string[] }
  | { state: 'failed'; error: string };

const FILTER_OPTIONS = archiveFilters.flatMap((option) =>
  option.value === 'all' ? [] : [{ value: option.value as Capability, label: option.label }]
);

const NEW = 'new';

interface AddSheetProps {
  data: DesignData;
  picked: Picked[];
  /** The project to offer first, when one was open in the panel. */
  suggestedProjectId: string | null;
  onLeaveOut: (key: number) => void;
  onPickMore: () => void;
  /** Called with each file as it lands on the site. */
  onAdded: (result: UploadResult) => void;
  /** Close the sheet. `firstPieceId` is the first piece added, if any were. */
  onClose: (firstPieceId: string | null) => void;
}

/** The size a browser draws an image at, which accounts for a photo stored on its side. */
function drawnSize(url: string): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () =>
      resolve(image.naturalWidth > 0 ? { width: image.naturalWidth, height: image.naturalHeight } : null);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

/**
 * Adding files: name each one, say which project they belong to, and send
 * them. Files go one at a time, because each is measured (and a video is
 * converted) on this computer before the next starts.
 */
export default function AddSheet({
  data,
  picked,
  suggestedProjectId,
  onLeaveOut,
  onPickMore,
  onAdded,
  onClose,
}: AddSheetProps) {
  const [titles, setTitles] = useState<Record<number, string>>({});
  const [progress, setProgress] = useState<Record<number, Progress>>({});
  const [where, setWhere] = useState<string>(suggestedProjectId ?? NEW);
  const [fields, setFields] = useState({ title: '', client: '', discipline: '', year: String(new Date().getFullYear()) });
  const [filters, setFilters] = useState<Capability[]>([]);
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [complaint, setComplaint] = useState<string | null>(null);

  const stop = useRef(false);
  const firstAdded = useRef<string | null>(null);
  /** The project the files are going into, once the first file has made it. */
  const [target, setTarget] = useState<{ id: string; title: string } | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const stateOf = (key: number): Progress => progress[key] ?? { state: 'ready' };
  const titleOf = (item: Picked) => titles[item.key] ?? titleFromFileName(item.file.name);

  const usable = picked.filter((item) => item.kind !== null);
  const left = usable.filter((item) => stateOf(item.key).state !== 'done');
  const added = usable.length - left.length;
  const existing = where !== NEW ? data.projects.find((project) => project.id === where) : undefined;

  const clients = Array.from(new Set(data.projects.map((project) => project.client))).sort();
  const kinds = Array.from(new Set(data.projects.map((project) => project.discipline).filter(Boolean))).sort();

  const checkYear = (value: string) => {
    const year = value.trim();
    return year === '' || (/^\d{4}$/.test(year) && Number(year) >= 1900 && Number(year) <= 2100)
      ? null
      : 'A four-digit year.';
  };
  const yearProblem = checkYear(fields.year);

  const run = async () => {
    setComplaint(null);
    let projectId = target?.id ?? existing?.id ?? null;

    if (!projectId) {
      if (where !== NEW) return setComplaint('That project is no longer here. Choose another.');
      if (!fields.title.trim()) return setComplaint('Give the new project a title.');
      if (!fields.client.trim()) return setComplaint('Say who the work was for. Your own name is fine for personal work.');
      if (yearProblem) return setComplaint('The year needs to be four digits, or left empty.');
    }
    if (left.some((item) => !titleOf(item).trim())) return setComplaint('Every file needs a title.');

    stop.current = false;
    setStopping(false);
    setRunning(true);

    for (const item of left) {
      if (stop.current || !alive.current) break;

      const details: UploadDetails = { name: item.file.name, title: titleOf(item).trim() };
      const shown = item.url ? await drawnSize(item.url) : null;
      if (shown) details.shown = shown;
      if (projectId) {
        details.projectId = projectId;
      } else {
        details.newProject = {
          title: fields.title.trim(),
          client: fields.client.trim(),
          discipline: fields.discipline.trim(),
          ...(fields.year.trim() ? { year: Number(fields.year) } : {}),
          capabilities: filters,
        };
      }

      const set = (next: Progress) => {
        if (alive.current) setProgress((all) => ({ ...all, [item.key]: next }));
      };
      set({ state: 'sending', sent: 0 });

      try {
        const result = await uploadFile(item.file, details, (sent) =>
          set(sent < 1 ? { state: 'sending', sent } : { state: 'working' })
        ).done;
        projectId = result.projectId;
        firstAdded.current ??= result.pieceId;
        const project = result.data.projects.find((entry) => entry.id === result.projectId);
        if (alive.current) setTarget({ id: result.projectId, title: project?.title ?? fields.title });
        set({ state: 'done', notes: result.notes });
        onAdded(result);
      } catch (error) {
        set({ state: 'failed', error: messageOf(error) });
      }
    }

    if (alive.current) {
      setRunning(false);
      setStopping(false);
    }
  };

  const total = usable.reduce((sum, item) => sum + item.file.size, 0);
  const failed = usable.filter((item) => stateOf(item.key).state === 'failed').length;
  const finished = usable.length > 0 && left.length === 0;

  return (
    <section aria-labelledby="add-files" className="space-y-6">
      <div>
        <div className="flex items-baseline justify-between gap-4">
          <h2 id="add-files" className="text-[17px] font-medium tracking-[-0.01em] text-neutral-950">
            Add files
          </h2>
          <span className="text-[15px]">
            <TextButton onClick={() => onClose(firstAdded.current)} disabled={running}>
              {finished || added > 0 ? 'Done' : 'Cancel'}
            </TextButton>
          </span>
        </div>
        <p className="mt-1 text-[13px] leading-snug text-neutral-500">
          {picked.length === 0
            ? 'No files yet. Drop some anywhere on this page.'
            : `${usable.length === 1 ? '1 file' : `${usable.length} files`}, ${formatBytes(total)}.${
                added > 0 ? ` ${added} added.` : ''
              }${failed > 0 ? ` ${failed} not added.` : ''}`}
        </p>
      </div>

      {picked.length > 0 && (
        <ul className="space-y-4">
          {picked.map((item) => {
            const state = stateOf(item.key);
            const locked = running || state.state === 'done';
            return (
              <li key={item.key} className="flex gap-3">
                <span className="relative flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden bg-neutral-100 text-[13px] text-neutral-500">
                  {item.url ? (
                    // A file that is still on this computer, so there is nothing for next/image to optimise.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={item.url} alt="" className="h-full w-full object-cover" />
                  ) : item.kind === 'video' ? (
                    'Video'
                  ) : (
                    endingOf(item.file.name).slice(1).toUpperCase() || 'File'
                  )}
                </span>

                <div className="min-w-0 flex-1">
                  {item.kind === null ? (
                    <p className="text-[15px] leading-snug text-neutral-950">
                      <span className="break-all">{item.file.name}</span>
                      <span className="mt-0.5 block text-[13px] text-red-700">
                        This kind of file cannot go on the page. Export it as one of: {ACCEPTED_NAMES}.
                      </span>
                    </p>
                  ) : (
                    <TextField
                      label="Title"
                      value={titleOf(item)}
                      required
                      disabled={locked}
                      onChange={(title) => setTitles((all) => ({ ...all, [item.key]: title }))}
                    />
                  )}

                  <p className="mt-1 flex flex-wrap items-baseline gap-x-3 text-[13px] leading-snug text-neutral-500">
                    {item.kind !== null && (
                      <span className="break-all">
                        {item.file.name}, {formatBytes(item.file.size)}
                      </span>
                    )}
                    {!locked && <TextButton onClick={() => onLeaveOut(item.key)}>Leave out</TextButton>}
                  </p>

                  {state.state === 'sending' && (
                    <p className="mt-1 text-[13px] text-neutral-950">Sending, {Math.round(state.sent * 100)}%</p>
                  )}
                  {state.state === 'working' && (
                    <p className="mt-1 text-[13px] text-neutral-950">
                      {item.kind === 'video' ? 'Measuring and converting. A long video takes a while.' : 'Measuring'}
                    </p>
                  )}
                  {state.state === 'done' && (
                    <p className="mt-1 text-[13px] text-neutral-950">
                      Added
                      {state.notes.map((note) => (
                        <span key={note} className="block text-neutral-500">
                          {note}
                        </span>
                      ))}
                    </p>
                  )}
                  {state.state === 'failed' && (
                    <p className="mt-1 whitespace-pre-line text-[13px] text-red-700">Not added. {state.error}</p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {!running && !finished && (
        <p className="text-[15px]">
          <TextButton onClick={onPickMore}>Choose more files</TextButton>
        </p>
      )}

      {usable.length > 0 && !finished && (
        <>
          <hr className="border-neutral-200" />

          {target ? (
            <p className="text-[15px] leading-snug text-neutral-950">
              Going into {target.title}.
            </p>
          ) : (
            <fieldset disabled={running} className="space-y-4">
              <div>
                <label htmlFor="add-where" className="block text-[13px] leading-snug text-neutral-500">
                  Project
                </label>
                <select
                  id="add-where"
                  value={where}
                  onChange={(event) => setWhere(event.target.value)}
                  className="mt-1 block w-full border border-neutral-300 bg-white px-2 py-1.5 text-[15px] leading-snug text-neutral-950 focus:border-neutral-950 focus:outline-none"
                >
                  <option value={NEW}>A new project</option>
                  {data.projects.map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.title} ({project.client})
                    </option>
                  ))}
                </select>
              </div>

              {where === NEW && (
                <>
                  <TextField
                    label="Project title"
                    value={fields.title}
                    placeholder="Conference booth"
                    onChange={(title) => setFields((all) => ({ ...all, title }))}
                  />
                  <TextField
                    label="Client"
                    value={fields.client}
                    suggestions={clients}
                    onChange={(client) => setFields((all) => ({ ...all, client }))}
                    hint="The first line of each tile's label. Files are kept in a folder with this name."
                  />
                  <TextField
                    label="Kind of work"
                    value={fields.discipline}
                    suggestions={kinds}
                    placeholder="Social design, Cover art…"
                    onChange={(discipline) => setFields((all) => ({ ...all, discipline }))}
                  />
                  <TextField
                    label="Year"
                    value={fields.year}
                    check={checkYear}
                    onChange={(year) => setFields((all) => ({ ...all, year }))}
                  />
                  <Checks
                    label="Shown under"
                    options={FILTER_OPTIONS}
                    value={filters}
                    onChange={setFilters}
                    hint="Which filters bring this project up. It is always under All."
                  />
                </>
              )}
            </fieldset>
          )}

          {complaint && <p className="text-[15px] leading-snug text-red-700">{complaint}</p>}

          <p className="flex flex-wrap items-baseline gap-x-5 gap-y-2 text-[15px]">
            {running ? (
              <>
                <span className="text-neutral-950">
                  Adding {Math.min(added + 1, usable.length)} of {usable.length}
                </span>
                <TextButton
                  onClick={() => {
                    stop.current = true;
                    setStopping(true);
                  }}
                  disabled={stopping}
                >
                  {stopping ? 'Stopping after this file' : 'Stop after this file'}
                </TextButton>
              </>
            ) : (
              <button
                type="button"
                onClick={run}
                className="bg-neutral-950 px-4 py-2 text-white hover:bg-neutral-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-950"
              >
                {failed > 0 || added > 0
                  ? `Try the ${left.length === 1 ? 'one that is left' : `${left.length} that are left`}`
                  : `Add ${usable.length === 1 ? 'this file' : `these ${usable.length} files`}`}
              </button>
            )}
          </p>
        </>
      )}

      {finished && (
        <p className="text-[15px] leading-snug text-neutral-950">
          {usable.length === 1 ? 'Added' : 'All added'}
          {target ? ` to ${target.title}` : ''}, at the end of the grid.{' '}
          {usable.length === 1 ? 'It is' : 'They are'} on this computer only until the change is committed and
          pushed.
        </p>
      )}
    </section>
  );
}
