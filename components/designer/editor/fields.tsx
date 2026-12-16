'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

/** The few form controls the edit page is made of. Plain type, square corners. */

const LABEL = 'block text-[13px] leading-snug text-neutral-500';
const INPUT =
  'mt-1 block w-full border border-neutral-300 bg-white px-2.5 py-1.5 text-[15px] leading-snug text-neutral-950 placeholder:text-neutral-400 focus:border-neutral-950 focus:outline-none disabled:bg-neutral-100 disabled:text-neutral-500';

interface TextFieldProps {
  label: string;
  value: string;
  /** Called as the text changes, but never with an empty value for a required field. */
  onChange: (value: string) => void;
  /** Called when the field is left, so anything waiting can be saved. */
  onDone?: () => void;
  required?: boolean;
  multiline?: boolean;
  placeholder?: string;
  /** Suggestions offered as the person types. */
  suggestions?: string[];
  hint?: ReactNode;
  disabled?: boolean;
  autoFocus?: boolean;
  /** Returns what is wrong with a value, or nothing if it is fine. */
  check?: (value: string) => string | null;
}

/**
 * A text field that keeps what is being typed to itself until it is usable.
 * Clearing a required field shows why that will not do, and leaving it empty
 * puts the last good value back.
 */
export function TextField({
  label,
  value,
  onChange,
  onDone,
  required = false,
  multiline = false,
  placeholder,
  suggestions,
  hint,
  disabled,
  autoFocus,
  check,
}: TextFieldProps) {
  const id = useId();
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);

  // Follow the saved value, except while it is being typed over.
  useEffect(() => {
    if (!focused.current) setDraft(value);
  }, [value]);

  const problem =
    required && !draft.trim() ? `${label} cannot be empty.` : check ? check(draft) : null;

  const change = (next: string) => {
    setDraft(next);
    const bad = (required && !next.trim()) || (check ? check(next) !== null : false);
    if (!bad) onChange(next);
  };

  const shared = {
    id,
    value: draft,
    placeholder,
    disabled,
    autoFocus,
    'aria-invalid': problem ? true : undefined,
    'aria-describedby': problem || hint ? `${id}-note` : undefined,
    className: INPUT,
    onFocus: () => {
      focused.current = true;
    },
    onBlur: () => {
      focused.current = false;
      if (problem) setDraft(value);
      onDone?.();
    },
  };

  return (
    <div>
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      {multiline ? (
        <textarea {...shared} rows={4} onChange={(event) => change(event.target.value)} />
      ) : (
        <input
          {...shared}
          type="text"
          list={suggestions && suggestions.length > 0 ? `${id}-list` : undefined}
          autoComplete="off"
          onChange={(event) => change(event.target.value)}
        />
      )}
      {suggestions && suggestions.length > 0 && (
        <datalist id={`${id}-list`}>
          {suggestions.map((item) => (
            <option key={item} value={item} />
          ))}
        </datalist>
      )}
      {(problem || hint) && (
        <p id={`${id}-note`} className={`mt-1 text-[13px] leading-snug ${problem ? 'text-red-700' : 'text-neutral-500'}`}>
          {problem ?? hint}
        </p>
      )}
    </div>
  );
}

interface ChecksProps<T extends string> {
  label: string;
  options: Array<{ value: T; label: string }>;
  value: T[];
  onChange: (value: T[]) => void;
  hint?: ReactNode;
  disabled?: boolean;
}

/** A short list of things that can each be on or off. */
export function Checks<T extends string>({ label, options, value, onChange, hint, disabled }: ChecksProps<T>) {
  return (
    <fieldset disabled={disabled}>
      <legend className={LABEL}>{label}</legend>
      <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1.5 text-[15px] leading-snug text-neutral-950">
        {options.map((option) => {
          const on = value.includes(option.value);
          return (
            <label key={option.value} className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                className="h-[15px] w-[15px] accent-neutral-950"
                checked={on}
                onChange={() =>
                  // Kept in the order the page lists them, whatever order they were ticked in.
                  onChange(
                    options
                      .map((item) => item.value)
                      .filter((item) => (item === option.value ? !on : value.includes(item)))
                  )
                }
              />
              {option.label}
            </label>
          );
        })}
      </div>
      {hint && <p className="mt-1 text-[13px] leading-snug text-neutral-500">{hint}</p>}
    </fieldset>
  );
}

interface ChoicesProps<T extends string> {
  label: string;
  options: Array<{ value: T; label: string; mark?: ReactNode }>;
  /** The chosen one, or null when none of the options is in force. */
  value: T | null;
  onChange: (value: T) => void;
  hint?: ReactNode;
}

/** One of a few, shown as plain words: the chosen one is underlined. */
export function Choices<T extends string>({ label, options, value, onChange, hint }: ChoicesProps<T>) {
  return (
    <div role="group" aria-label={label}>
      <p className={LABEL}>{label}</p>
      <div className="mt-1.5 flex flex-wrap items-end gap-x-4 gap-y-2 text-[15px] leading-snug">
        {options.map((option) => {
          const on = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(option.value)}
              className={`flex flex-col items-start gap-1.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-neutral-950 ${
                on
                  ? 'text-neutral-950 underline decoration-1 underline-offset-[5px]'
                  : 'text-neutral-400 hover:text-neutral-950'
              }`}
            >
              {option.mark}
              {option.label}
            </button>
          );
        })}
      </div>
      {hint && <p className="mt-1.5 text-[13px] leading-snug text-neutral-500">{hint}</p>}
    </div>
  );
}

/** A quiet text button, for actions that sit in a line of text. */
export function TextButton({
  children,
  onClick,
  disabled,
  danger = false,
  strong = false,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  strong?: boolean;
}) {
  const tone = danger
    ? 'text-red-700 hover:text-red-900'
    : strong
      ? 'text-neutral-950'
      : 'text-neutral-500 hover:text-neutral-950';
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`underline decoration-1 underline-offset-[5px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-neutral-950 disabled:cursor-default disabled:text-neutral-300 disabled:no-underline ${tone}`}
    >
      {children}
    </button>
  );
}
