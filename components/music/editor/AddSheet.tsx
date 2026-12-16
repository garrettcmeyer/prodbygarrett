'use client';

import { useEffect, useRef, useState } from 'react';
import { Choices, TextButton, TextField } from '@/components/designer/editor/fields';
import { formatBytes, messageOf } from '@/components/designer/editor/model';
import { titleFromFileName } from '@/lib/designSchema';
import type { MusicRelease } from '@/lib/musicSchema';
import type { UploadDetails, UploadResult } from '@/lib/musicEditor/types';
import { uploadFile } from './client';

/** A file waiting to be added. */
export interface Picked {
  key: number;
  file: File;
  kind: 'audio' | 'cover';
}

type Progress =
  | { state: 'ready' }
  | { state: 'sending'; sent: number }
  | { state: 'working' }
  | { state: 'done' }
  | { state: 'left out' }
  | { state: 'failed'; error: string };

/** What the songs become. */
type Plan = 'release' | 'separate' | 'tracks';

interface AddSheetProps {
  picked: Picked[];
  /** The release that is open, which the songs could be added to. */
  open: MusicRelease | null;
  onLeaveOut: (key: number) => void;
  /** Called with each file as it lands on the site. */
  onAdded: (result: UploadResult) => void;
  /**
   * Close the sheet. `releaseId` is the release to show next, if anything was
   * added, and `notes` is what was done to the files that is worth knowing.
   */
  onClose: (releaseId: string | null, notes: string[]) => void;
}

function progressText(progress: Progress): string {
  switch (progress.state) {
    case 'ready':
      return '';
    case 'sending':
      return `Sending, ${Math.round(progress.sent * 100)}%`;
    case 'working':
      return 'Working on it';
    case 'done':
      return 'Added';
    case 'left out':
      return 'Left out';
    case 'failed':
      return progress.error;
  }
}

/**
 * Adding songs: say what they are, and send them one at a time. Each is
 * measured on this computer as it arrives, and only a short preview of it is
 * published.
 */
export default function AddSheet({ picked, open, onLeaveOut, onAdded, onClose }: AddSheetProps) {
  const songs = picked.filter((item) => item.kind === 'audio');
  const covers = picked.filter((item) => item.kind === 'cover');
  const several = songs.length > 1;

  const [plan, setPlan] = useState<Plan>('release');
  const [title, setTitle] = useState(() => (songs[0] ? titleFromFileName(songs[0].file.name) : ''));
  const [titled, setTitled] = useState(false);
  const [progress, setProgress] = useState<Record<number, Progress>>({});
  const [running, setRunning] = useState(false);
  const [finished, setFinished] = useState<{ releaseId: string | null; notes: string[] } | null>(null);
  const stop = useRef<(() => void) | null>(null);

  // Until a title has been typed, it follows the first song's file.
  const firstName = songs[0]?.file.name ?? '';
  useEffect(() => {
    if (!titled && firstName) setTitle(titleFromFileName(firstName));
  }, [titled, firstName]);

  // A plan that is no longer on offer falls back to the first one.
  const plans: Array<{ value: Plan; label: string }> = [
    { value: 'release', label: several ? `One release with ${songs.length} tracks` : 'A new release' },
    ...(several ? [{ value: 'separate' as const, label: `${songs.length} releases, one for each song` }] : []),
    ...(open
      ? [{ value: 'tracks' as const, label: several ? `${songs.length} more tracks on ${open.title}` : `Another track on ${open.title}` }]
      : []),
  ];
  const chosen: Plan = plans.some((option) => option.value === plan) ? plan : 'release';

  // The cover goes with the songs only when they make one new release.
  const cover = chosen === 'release' ? (covers[0] ?? null) : null;
  const spare = covers.filter((item) => item !== cover);

  const set = (key: number, next: Progress) => setProgress((all) => ({ ...all, [key]: next }));

  const send = async (item: Picked, details: UploadDetails): Promise<UploadResult | null> => {
    set(item.key, { state: 'sending', sent: 0 });
    const upload = uploadFile(item.file, details, (sent) =>
      set(item.key, sent >= 1 ? { state: 'working' } : { state: 'sending', sent })
    );
    stop.current = upload.stop;
    try {
      const result = await upload.done;
      set(item.key, { state: 'done' });
      onAdded(result);
      return result;
    } catch (error) {
      set(item.key, { state: 'failed', error: messageOf(error) });
      return null;
    } finally {
      stop.current = null;
    }
  };

  const run = async () => {
    if (running || songs.length === 0) return;
    setRunning(true);
    const notes: string[] = [];
    let failed = 0;
    let releaseId: string | null = null;
    // With several songs, each note says which one it is about.
    const note = (result: UploadResult, name: string) =>
      result.notes.forEach((line) => notes.push(several ? `${name}: ${line}` : line));

    if (chosen === 'release') {
      const [first, ...rest] = songs;
      const made = await send(first, {
        name: first.file.name,
        as: 'release',
        title: title.trim() || undefined,
        ...(several ? { several: true } : {}),
      });
      if (!made) {
        // Without the release there is nothing to add the others to.
        failed += 1;
        rest.forEach((item) => set(item.key, { state: 'left out' }));
        if (cover) set(cover.key, { state: 'left out' });
      } else {
        releaseId = made.releaseId;
        note(made, first.file.name);
        for (const item of rest) {
          const added = await send(item, { name: item.file.name, as: 'track', release: made.releaseId });
          if (added) note(added, item.file.name);
          else failed += 1;
        }
        if (cover) {
          const added = await send(cover, { name: cover.file.name, as: 'cover', release: made.releaseId });
          if (added) added.notes.forEach((line) => notes.push(line));
          else failed += 1;
        }
      }
    } else {
      for (const item of songs) {
        const added = await send(
          item,
          chosen === 'tracks' && open
            ? { name: item.file.name, as: 'track', release: open.id }
            : { name: item.file.name, as: 'release' }
        );
        if (added) {
          releaseId ??= added.releaseId;
          note(added, item.file.name);
        } else {
          failed += 1;
        }
      }
    }

    spare.forEach((item) => set(item.key, { state: 'left out' }));
    setRunning(false);
    // With nothing to explain, the sheet gets out of the way.
    if (failed === 0) onClose(releaseId, notes);
    else setFinished({ releaseId, notes });
  };

  const row = (item: Picked, what: string) => {
    const state = progress[item.key] ?? { state: 'ready' };
    return (
      <li key={item.key} className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 border-t border-neutral-200 py-2">
        <span className="min-w-0 break-words text-neutral-950">{item.file.name}</span>
        <span className="text-[13px] text-neutral-500">
          {what}, {formatBytes(item.file.size)}
        </span>
        <span
          className={`ml-auto text-[13px] ${state.state === 'failed' ? 'whitespace-pre-line text-red-700' : 'text-neutral-500'}`}
          role={state.state === 'failed' ? 'alert' : undefined}
        >
          {state.state === 'ready' && !running && !finished ? (
            <TextButton onClick={() => onLeaveOut(item.key)}>Leave out</TextButton>
          ) : (
            progressText(state)
          )}
        </span>
      </li>
    );
  };

  return (
    <section aria-label="Add songs" className="max-w-[760px] text-[15px] leading-snug text-neutral-950">
      <h2 className="text-[17px] font-medium tracking-[-0.01em]">
        {songs.length === 1 ? 'Add a song' : `Add ${songs.length} songs`}
      </h2>

      <ul role="list" className="mt-4 border-b border-neutral-200">
        {songs.map((item) => row(item, 'song'))}
        {covers.map((item) => row(item, item === cover ? 'cover' : 'image'))}
      </ul>

      {songs.length === 0 ? (
        <p className="mt-4 text-neutral-500">There is no song left to add.</p>
      ) : (
        !finished && (
          <div className="mt-5 space-y-5">
            {plans.length > 1 && (
              <Choices label={several ? 'These are' : 'This is'} options={plans} value={chosen} onChange={setPlan} />
            )}
            {chosen === 'release' && (
              <div className="max-w-[420px]">
                <TextField
                  label="Title of the release"
                  value={title}
                  required
                  onChange={(next) => {
                    setTitled(true);
                    setTitle(next);
                  }}
                  hint={several ? 'Each track is named after its file. Names can be changed afterwards.' : undefined}
                />
              </div>
            )}
            {spare.length > 0 && (
              <p className="max-w-[60ch] text-[13px] text-neutral-500">
                {chosen === 'release'
                  ? 'A release has one cover, so only the first image is used.'
                  : 'The image is left out, because it is not clear which release it is the cover of. Open that release and drop the image on the page.'}
              </p>
            )}
            <p className="max-w-[60ch] text-[13px] text-neutral-500">
              The whole song is kept in the music-masters folder on this Mac. The site gets a preview of about
              thirty seconds, which you can move once it is added.
            </p>
          </div>
        )
      )}

      {finished && finished.notes.length > 0 && (
        <ul role="list" className="mt-4 max-w-[70ch] space-y-1 text-[13px] text-neutral-500">
          {finished.notes.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ul>
      )}

      <p className="mt-6 flex gap-6">
        {finished ? (
          <TextButton strong onClick={() => onClose(finished.releaseId, [])}>
            Done
          </TextButton>
        ) : (
          <>
            <TextButton strong disabled={running || songs.length === 0} onClick={() => void run()}>
              {running ? 'Adding' : songs.length === 1 ? 'Add it' : 'Add them'}
            </TextButton>
            {running ? (
              <TextButton onClick={() => stop.current?.()}>Stop this file</TextButton>
            ) : (
              <TextButton onClick={() => onClose(null, [])}>Cancel</TextButton>
            )}
          </>
        )}
      </p>
    </section>
  );
}
