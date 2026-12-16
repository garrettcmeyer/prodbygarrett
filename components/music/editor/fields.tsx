'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { TextButton } from '@/components/designer/editor/fields';
import { isDate } from '@/lib/musicSchema';

/**
 * The form controls the music edit page needs beyond the ones it shares with
 * the designs edit page (components/designer/editor/fields.tsx). They look the
 * same: plain type, square corners.
 */

const LABEL = 'block text-[13px] leading-snug text-neutral-500';
const INPUT =
  'mt-1 block w-full border border-neutral-300 bg-white px-2.5 py-1.5 text-[15px] leading-snug text-neutral-950 placeholder:text-neutral-400 focus:border-neutral-950 focus:outline-none disabled:bg-neutral-100 disabled:text-neutral-500';

/** A date, picked from the browser's own calendar. A cleared field keeps the date it had. */
export function DateField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) setDraft(value);
  }, [value]);

  return (
    <div>
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <input
        id={id}
        type="date"
        value={draft}
        className={INPUT}
        onFocus={() => {
          focused.current = true;
        }}
        onBlur={() => {
          focused.current = false;
          if (!isDate(draft)) setDraft(value);
        }}
        onChange={(event) => {
          setDraft(event.target.value);
          if (isDate(event.target.value)) onChange(event.target.value);
        }}
      />
    </div>
  );
}

/** Seconds as "1:05.3", for placing a cut. */
export function formatMoment(seconds: number): string {
  const tenths = Math.max(0, Math.round(seconds * 10));
  const whole = Math.floor(tenths / 10);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}.${tenths % 10}`;
}

/** "1:05.3", "65.3" or "1:05" as seconds, or nothing if it is none of those. */
export function parseMoment(text: string): number | null {
  const match = /^\s*(?:(\d{1,3}):)?(\d{1,4}(?:[.,]\d+)?)\s*$/.exec(text);
  if (!match) return null;
  const seconds = Number(match[2].replace(',', '.'));
  if (!Number.isFinite(seconds) || (match[1] !== undefined && seconds >= 60)) return null;
  return (match[1] === undefined ? 0 : Number(match[1]) * 60) + seconds;
}

/** A moment in a song, typed as minutes and seconds. It is taken on Enter or when the field is left. */
export function MomentField({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: number;
  onChange: (seconds: number) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const shown = formatMoment(value);
  const [draft, setDraft] = useState(shown);
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) setDraft(shown);
  }, [shown]);

  const take = () => {
    const seconds = parseMoment(draft);
    if (seconds === null) setDraft(shown);
    else if (Math.abs(seconds - value) >= 0.05) onChange(seconds);
    else setDraft(shown);
  };

  return (
    <div className="w-[7.5ch]">
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <input
        id={id}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={draft}
        disabled={disabled}
        className={`${INPUT} tabular-nums`}
        onFocus={() => {
          focused.current = true;
        }}
        onBlur={() => {
          focused.current = false;
          take();
        }}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            take();
          }
        }}
      />
    </div>
  );
}

/** A two-step removal: the first press asks, the second does it. */
export function Remove({
  label,
  question,
  onConfirm,
}: {
  label: string;
  question: string;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  useEffect(() => setAsking(false), [label, question]);

  if (!asking) {
    return (
      <p className="text-[15px]">
        <TextButton danger onClick={() => setAsking(true)}>
          {label}
        </TextButton>
      </p>
    );
  }
  return (
    <div className="max-w-[60ch] border border-red-700 p-3 text-[15px] leading-snug text-neutral-950">
      <p>{question}</p>
      <p className="mt-2 flex gap-5">
        <TextButton
          danger
          onClick={() => {
            setAsking(false);
            onConfirm();
          }}
        >
          Yes, take it off
        </TextButton>
        <TextButton onClick={() => setAsking(false)}>Keep it</TextButton>
      </p>
    </div>
  );
}
