/**
 * Bounds for the intake SLA setting (stage-3.md Phase 3.2, `IntakeSettingsForm`).
 *
 *
 * 15 minutes to one week. Tighter and a typo makes every row `breached` at once;
 * looser and the SLA never fires.
 */
export const MIN_INTAKE_SLA_MINUTES = 15;
export const MAX_INTAKE_SLA_MINUTES = 10080;
