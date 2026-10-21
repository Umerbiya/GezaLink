import type { z } from 'zod';
import { appError, type AppError } from './errors';

/**
 * Check an action's input against a core-sdk schema before any SQL runs (P5.4). On failure the
 * result is a `VALIDATION_ERROR` whose `message` is the first problem and whose `fields` carries
 * one message per input path, so a form can mark the field instead of showing a SQL code.
 * Not a `'use server'` module: it is plain synchronous code, imported by the actions.
 */
export function validateInput<S extends z.ZodTypeAny>(
  schema: S,
  input: unknown,
): { data: z.infer<S>; error: null } | { data: null; error: AppError } {
  const parsed = schema.safeParse(input);
  if (parsed.success) return { data: parsed.data, error: null };
  const fields: Record<string, string> = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path.join('.') || '_';
    if (!(key in fields)) fields[key] = issue.message;
  }
  const first = parsed.error.issues[0]?.message ?? 'Invalid input';
  return { data: null, error: appError('VALIDATION_ERROR', first, fields) };
}
