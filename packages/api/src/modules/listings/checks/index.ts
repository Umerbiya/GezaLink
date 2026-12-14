/**
 * `listings/checks` — the automated checks (S3.2). See `docs/nov_30/spec/listing-lifecycle.md` §2.
 */

export { CHECK_NAMES } from './types';
export type { CheckFacts, CheckName, CheckResult, CheckStatus, ListingSnapshot } from './types';
export { evaluateChecks, requestLiveEditSpotCheck, runChecks, summarize } from './run';
export type { CheckRun, CheckSummary, CheckTrigger } from './run';
export { autoPublishEligibility, shouldSpotCheck, MAX_WARNINGS, REMOVAL_LOOKBACK_DAYS } from './eligibility';
export type { Eligibility, EligibilityInput, IneligibleReason } from './eligibility';
export { reviewInPending } from './review';
export type { ReviewOutcome } from './review';
export { getLatestChecks, previewChecks, recheckListing } from './service';
export type { CheckReport } from './service';
export { DEFAULT_TEXT_POLICY, changedWording, checkLiveWording } from './text-policy';
export type { LiveWordingVerdict, WordingEdit } from './text-policy';
