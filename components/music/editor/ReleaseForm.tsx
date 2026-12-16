'use client';

import Image from 'next/image';
import { useRef } from 'react';
import { Choices, TextButton, TextField } from '@/components/designer/editor/fields';
import { formatReleased, isLink, releaseKind, type MusicRelease } from '@/lib/musicSchema';
import { AUDIO_TYPES, COVER_TYPES } from '@/lib/musicEditor/accepts';
import type { ReleasePatch, TrackPatch } from '@/lib/musicEditor/types';
import { DateField, Remove } from './fields';
import Trimmer from './Trimmer';

/** How a file being sent from this form is getting on. */
export interface Sending {
  text: string;
  failed?: boolean;
}

interface ReleaseFormProps {
  release: MusicRelease;
  /** Every release, for noticing a link that two of them share. */
  all: MusicRelease[];
  /** Whether songs and covers can be measured and converted on this computer. */
  tools: boolean;
  /** What was done to files just added here that is worth knowing. */
  notes: string[];
  onDismissNotes: () => void;
  onRelease: (patch: ReleasePatch) => void;
  onTrack: (trackId: string, patch: TrackPatch) => void;
  onCut: (trackId: string, start: number, end: number, nudge: boolean) => void;
  onOrder: (tracks: string[]) => void;
  /** Called when a field is left, so anything waiting can be saved. */
  onDone: () => void;
  onCover: (file: File) => void;
  onAudio: (trackId: string, file: File) => void;
  onTracks: (files: File[]) => void;
  /** Progress of files sent from here, by what they are for. See the keys below. */
  sending: Record<string, Sending>;
  onRemoveTrack: (trackId: string) => void;
  onRemoveRelease: () => void;
}

/** What a file sent from this form is filed under while it is on its way. */
export const sendingKey = {
  cover: (releaseId: string) => `cover ${releaseId}`,
  audio: (releaseId: string, trackId: string) => `audio ${releaseId} ${trackId}`,
  tracks: (releaseId: string) => `tracks ${releaseId}`,
};

const SERVICES = {
  spotify: { label: 'Spotify link', name: 'a Spotify', hosts: /(^|\.)spotify\.(com|link)$/i },
  appleMusic: { label: 'Apple Music link', name: 'an Apple Music', hosts: /(^|\.)apple\.com$/i },
} as const;

function hostOf(link: string): string {
  try {
    return new URL(link).hostname;
  } catch {
    return '';
  }
}

function SendingNote({ state }: { state: Sending | undefined }) {
  if (!state) return null;
  return (
    <p
      role={state.failed ? 'alert' : 'status'}
      className={`mt-1 max-w-[70ch] whitespace-pre-line text-[13px] leading-snug ${state.failed ? 'text-red-700' : 'text-neutral-500'}`}
    >
      {state.text}
    </p>
  );
}

/** Everything that is said about one release, and what the site plays of it. */
export default function ReleaseForm({
  release,
  all,
  tools,
  notes,
  onDismissNotes,
  onRelease,
  onTrack,
  onCut,
  onOrder,
  onDone,
  onCover,
  onAudio,
  onTracks,
  sending,
  onRemoveTrack,
  onRemoveRelease,
}: ReleaseFormProps) {
  const coverInput = useRef<HTMLInputElement>(null);
  const audioInput = useRef<HTMLInputElement>(null);
  const tracksInput = useRef<HTMLInputElement>(null);
  /** The track "Replace the audio" was pressed on. */
  const replacing = useRef<string | null>(null);

  const several = release.tracks.length > 1;
  const kind = releaseKind(release.tracks.length);
  const ids = release.tracks.map((track) => track.id);

  const move = (index: number, by: number) => {
    const next = [...ids];
    const [moved] = next.splice(index, 1);
    next.splice(index + by, 0, moved);
    onOrder(next);
  };

  const linkField = (key: 'spotify' | 'appleMusic') => {
    const service = SERVICES[key];
    const value = release[key] ?? '';
    const twin = value ? all.find((other) => other.id !== release.id && other[key] === value) : undefined;
    const hint = twin
      ? `${twin.title} has this same link. One of the two is probably wrong.`
      : value && !service.hosts.test(hostOf(value))
        ? `This does not look like ${service.name} link.`
        : undefined;
    return (
      <TextField
        label={service.label}
        value={value}
        placeholder="https://"
        onChange={(text) => onRelease({ [key]: text.trim() || null })}
        onDone={onDone}
        check={(text) =>
          text.trim() === '' || isLink(text.trim()) ? null : 'A link is the full address, starting with https://'
        }
        hint={hint}
      />
    );
  };

  return (
    <article aria-label={release.title} className="max-w-[1100px] text-[15px] leading-snug text-neutral-950">
      <h2 className="text-[17px] font-medium tracking-[-0.01em]">{release.title}</h2>
      <p className="mt-0.5 text-neutral-500">
        {[release.artist, kind, formatReleased(release.released)].filter(Boolean).join(', ')}
      </p>

      {notes.length > 0 && (
        <div className="mt-4 max-w-[80ch] border border-neutral-300 p-3">
          <ul role="list" className="space-y-1">
            {notes.map((line, index) => (
              <li key={index}>{line}</li>
            ))}
          </ul>
          <p className="mt-2">
            <TextButton onClick={onDismissNotes}>Dismiss</TextButton>
          </p>
        </div>
      )}

      <div className="mt-5 flex flex-col gap-x-7 gap-y-5 sm:flex-row sm:items-start">
        <div className="w-[200px] shrink-0">
          <div
            className="relative aspect-square overflow-hidden bg-neutral-100"
            style={release.cover ? { backgroundColor: release.cover.tone } : undefined}
          >
            {release.cover ? (
              <Image src={release.cover.src} alt={`${release.title} cover art`} fill sizes="200px" className="object-cover" />
            ) : (
              <p className="absolute inset-0 flex items-center justify-center text-[13px] text-neutral-500">
                No cover yet
              </p>
            )}
          </div>
          <p className="mt-2">
            <TextButton disabled={!tools} onClick={() => coverInput.current?.click()}>
              {release.cover ? 'Replace the cover' : 'Add a cover'}
            </TextButton>
          </p>
          <SendingNote state={sending[sendingKey.cover(release.id)]} />
        </div>

        <div className="grid min-w-0 flex-1 gap-x-5 gap-y-4 sm:grid-cols-2">
          <TextField
            label="Title"
            value={release.title}
            required
            onChange={(title) => onRelease({ title })}
            onDone={onDone}
          />
          <TextField
            label="Artist"
            value={release.artist}
            onChange={(artist) => onRelease({ artist })}
            onDone={onDone}
            suggestions={Array.from(new Set(all.map((other) => other.artist).filter(Boolean))).sort()}
          />
          <TextField
            label="Credits"
            value={release.credits}
            onChange={(credits) => onRelease({ credits })}
            onDone={onDone}
            suggestions={Array.from(new Set(all.map((other) => other.credits).filter(Boolean))).sort()}
            hint="What you did on it, as it should read on the page."
          />
          <DateField label="Release date" value={release.released} onChange={(released) => onRelease({ released })} />
          {linkField('spotify')}
          {linkField('appleMusic')}
          <Choices
            label="On the page"
            options={[
              { value: 'regular', label: 'With the rest' },
              { value: 'featured', label: 'Highlighted' },
            ]}
            value={release.featured ? 'featured' : 'regular'}
            onChange={(value) => onRelease({ featured: value === 'featured' })}
            hint="Highlighted releases come first on the page."
          />
        </div>
      </div>

      <h3 className="mt-9 text-[17px] font-medium tracking-[-0.01em]">{several ? 'Tracks' : 'Preview'}</h3>
      <p className="mt-1 max-w-[80ch] text-[13px] text-neutral-500">
        The site plays the marked stretch of {several ? 'each song' : 'the song'}. Click the song to listen from
        there. Drag the stretch to move it, or drag one of its ends. With an end selected, the arrow keys move it
        a tenth of a second.
      </p>

      {release.tracks.map((track, index) => (
        <section key={track.id} aria-label={track.title} className="mt-5 border-t border-neutral-200 pt-5">
          {several && (
            <div className="mb-4 flex flex-wrap items-end gap-x-5 gap-y-2">
              <div className="w-[340px] max-w-full">
                <TextField
                  label={`Track ${index + 1}`}
                  value={track.title}
                  required
                  onChange={(title) => onTrack(track.id, { title })}
                  onDone={onDone}
                />
              </div>
              <p className="flex gap-x-5 pb-[7px]">
                <TextButton disabled={index === 0} onClick={() => move(index, -1)}>
                  Move up
                </TextButton>
                <TextButton disabled={index === ids.length - 1} onClick={() => move(index, 1)}>
                  Move down
                </TextButton>
              </p>
            </div>
          )}

          <Trimmer
            releaseId={release.id}
            track={track}
            fixed={!tools}
            onCut={(start, end, nudge) => onCut(track.id, start, end, nudge)}
          />

          <div className="mt-4 flex flex-wrap items-start gap-x-6 gap-y-2">
            <p>
              <TextButton
                disabled={!tools}
                onClick={() => {
                  replacing.current = track.id;
                  audioInput.current?.click();
                }}
              >
                Replace the audio
              </TextButton>
            </p>
            {several && (
              <Remove
                label="Take this track off"
                question={`Take ${track.title} off ${release.title}? Its files move to the removed-music folder on this Mac, and it can be put back.`}
                onConfirm={() => onRemoveTrack(track.id)}
              />
            )}
          </div>
          <SendingNote state={sending[sendingKey.audio(release.id, track.id)]} />
        </section>
      ))}

      <div className="mt-6 border-t border-neutral-200 pt-5">
        <p>
          <TextButton disabled={!tools} onClick={() => tracksInput.current?.click()}>
            Add a track
          </TextButton>
        </p>
        <SendingNote state={sending[sendingKey.tracks(release.id)]} />
        <p className="mt-1 max-w-[70ch] text-[13px] text-neutral-500">
          With two to six tracks the page calls a release an EP, and with seven or more an album.
        </p>
      </div>

      <div className="mt-9 border-t border-neutral-200 pt-5">
        <Remove
          label="Take this release off the site"
          question={`Take ${release.title} off the site? Its files move to the removed-music folder on this Mac, and it can be put back.`}
          onConfirm={onRemoveRelease}
        />
      </div>

      <input
        ref={coverInput}
        type="file"
        hidden
        accept={COVER_TYPES.join(',')}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) onCover(file);
        }}
      />
      <input
        ref={audioInput}
        type="file"
        hidden
        accept={AUDIO_TYPES.join(',')}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file && replacing.current) onAudio(replacing.current, file);
        }}
      />
      <input
        ref={tracksInput}
        type="file"
        hidden
        multiple
        accept={AUDIO_TYPES.join(',')}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = '';
          if (files.length > 0) onTracks(files);
        }}
      />
    </article>
  );
}
