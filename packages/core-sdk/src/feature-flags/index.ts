/**
 * Feature flags: the vocabulary shared by the API, the portal and the mobile config response (v2 S0.2).
 *
 * Evaluation lives in `packages/api/src/modules/admin/flags.ts`; this file is only the data shapes, so
 * it stays free of Node and Next imports.
 */

import { z } from 'zod';

/**
 * Every flag that exists. A migration seeds these (all off); adding one means a migration and a line here. A key must have a
 * production reader (`flag-readers.test.ts` fails otherwise): a switch that gates nothing is a placebo kill switch.
 */
export const FLAG_KEYS = [
  'v2_listing_wizard',
  'v2_verification',
  'v2_billing',
  'v2_boosts',
  'v2_subscriptions',
  'v2_messaging',
  'v2_offers',
  'v2_viewings',
  'v2_phone_reveal',
  'v2_smart_search',
  'v2_imports',
] as const;

export type FlagKey = (typeof FLAG_KEYS)[number];

/**
 * Who an *enabled* flag is on for. `{}` means everyone. Present keys are OR-ed: an actor is in the audience
 * when they match any of them. `strict()` so a typo such as `role` fails the parse and the flag fails closed,
 * instead of silently widening to everyone.
 */
export const featureFlagAudienceSchema = z
  .object({
    roles: z.array(z.string().min(1)).min(1).optional(),
    profile_ids: z.array(z.string().uuid()).min(1).optional(),
    percent: z.number().int().min(0).max(100).optional(),
  })
  .strict();

export type FeatureFlagAudience = z.infer<typeof featureFlagAudienceSchema>;

/** `GET /v1/config`. */
export const appConfigSchema = z
  .object({
    /** Flags as evaluated for the caller, so a mobile build never sees an audience. */
    flags: z.record(z.string(), z.boolean()),
    /** The floor below which the installed app must update (`MOBILE_MIN_VERSION_*`). */
    min_supported_version: z.string(),
    /** Whether posting is charged. Always false until Stage 4 adds `system_configuration.billing_enforce`. */
    billing_enforce: z.boolean(),
  })
  .strict();

export type AppConfig = z.infer<typeof appConfigSchema>;
