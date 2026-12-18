'use client';

import { useEffect, useRef } from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

export const OTP_LENGTH = 6;

/**
 * One box per digit, the way every professional sign-in does it.
 *
 * - Typing a digit moves to the next box; Backspace clears a box, then steps back.
 * - Arrow keys, Home and End move between boxes.
 * - Pasting a code (or the OS one-time-code autofill, which arrives as a multi-digit
 *   `onChange` in the first box) fills every box at once.
 * - `onComplete` fires once the last digit is in, so the caller can submit without an
 *   extra tap.
 *
 * The value is a plain digit string held by the parent, so a resend or a wrong code can
 * clear it by setting `value` to `''`.
 */
export function OtpInput({
  value,
  onChange,
  onComplete,
  length = OTP_LENGTH,
  disabled = false,
  invalid = false,
  autoFocus = true,
  label,
}: {
  value: string;
  onChange: (next: string) => void;
  onComplete?: (code: string) => void;
  length?: number;
  disabled?: boolean;
  invalid?: boolean;
  autoFocus?: boolean;
  /** Accessible name of the whole group; each box is "label, digit n of 6". */
  label: string;
}) {
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const digits = Array.from({ length }, (_, i) => value[i] ?? '');

  useEffect(() => {
    if (autoFocus) refs.current[0]?.focus();
  }, [autoFocus]);

  // A cleared value (after a resend or a rejected code) puts the cursor back on the first box.
  useEffect(() => {
    if (value === '' && !disabled) refs.current[0]?.focus();
  }, [value, disabled]);

  const focusAt = (i: number) => {
    const el = refs.current[Math.max(0, Math.min(length - 1, i))];
    el?.focus();
    el?.select();
  };

  const commit = (next: string) => {
    const clean = next.replace(/\D/g, '').slice(0, length);
    onChange(clean);
    if (clean.length === length) onComplete?.(clean);
  };

  const onBoxChange = (i: number, raw: string) => {
    const typed = raw.replace(/\D/g, '');
    if (!typed) return;
    // More than one digit at once: a paste, or the one-time-code autofill. Spread it from this box.
    const next = (value.slice(0, i) + typed).slice(0, length);
    commit(next);
    focusAt(Math.min(i + typed.length, length - 1));
  };

  const onKeyDown = (i: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    switch (e.key) {
      case 'Backspace': {
        e.preventDefault();
        if (digits[i]) {
          commit(value.slice(0, i) + value.slice(i + 1));
        } else if (i > 0) {
          commit(value.slice(0, i - 1) + value.slice(i));
          focusAt(i - 1);
        }
        break;
      }
      case 'Delete':
        e.preventDefault();
        commit(value.slice(0, i) + value.slice(i + 1));
        break;
      case 'ArrowLeft':
        e.preventDefault();
        focusAt(i - 1);
        break;
      case 'ArrowRight':
        e.preventDefault();
        focusAt(i + 1);
        break;
      case 'Home':
        e.preventDefault();
        focusAt(0);
        break;
      case 'End':
        e.preventDefault();
        focusAt(length - 1);
        break;
    }
  };

  const onPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '');
    if (!pasted) return;
    e.preventDefault();
    commit(pasted);
    focusAt(Math.min(pasted.length, length - 1));
  };

  return (
    <div role="group" aria-label={label} className="flex justify-center gap-2 sm:gap-2.5">
      {digits.map((d, i) => (
        <Input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          // Only the first box asks the OS for the SMS / email code; the rest would offer it six times.
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          name={i === 0 ? 'otp' : undefined}
          aria-label={`${label} ${i + 1} / ${length}`}
          aria-invalid={invalid || undefined}
          disabled={disabled}
          value={d}
          maxLength={i === 0 ? length : 1}
          onChange={(e) => onBoxChange(i, e.target.value)}
          onKeyDown={(e) => onKeyDown(i, e)}
          onPaste={onPaste}
          onFocus={(e) => e.currentTarget.select()}
          className={cn(
            'h-12 w-10 px-0 text-center text-xl font-semibold tabular-nums sm:w-11 md:text-xl',
            d && 'border-primary/60 bg-primary/5',
          )}
        />
      ))}
    </div>
  );
}
