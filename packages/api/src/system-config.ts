'use server';
import { err, appError } from './errors';
import { MAX_INTAKE_SLA_MINUTES, MIN_INTAKE_SLA_MINUTES } from './intake-settings';

import { prisma, Prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { getCurrentSystemConfig } from './system-config-core';
import { invalidateSystemSettings, SYSTEM_SETTING_KEYS, validateSettingsPatch, type SystemSettings } from './system-settings';
import { revalidatePath } from 'next/cache';
import { blockedWriteError } from './write-guard';
import { authorizeFor } from './domain/authorize';
import { can } from './domain/permissions';

export async function getSystemConfig() {
  try {
    const config = await getCurrentSystemConfig();
    // serialize decimal to string
    return {
      data: {
        ...config,
        anti_leakage_threshold_etb: config.anti_leakage_threshold_etb.toString(),
        variance_tolerance_pct: config.variance_tolerance_pct.toString(),
      },
      error: null
    };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export interface IntakeWorkingHours {
  timezone: string;
  start: string; // "HH:MM"
  end: string; // "HH:MM"
  days: number[]; // 0=Sun..6=Sat
}

function isValidWorkingHours(v: unknown): v is IntakeWorkingHours {
  if (!v || typeof v !== 'object') return false;
  const w = v as Record<string, unknown>;
  const hhmm = /^([01]\d|2[0-3]):([0-5]\d)$/;
  return (
    typeof w.timezone === 'string' && w.timezone.trim() !== '' &&
    typeof w.start === 'string' && hhmm.test(w.start) &&
    typeof w.end === 'string' && hhmm.test(w.end) &&
    Array.isArray(w.days) && w.days.length > 0 && w.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)
  );
}

export async function updateSystemConfig(input: {
  anti_leakage_threshold_etb?: string;
  boost_cap_per_subcity?: number;
  call_center_phone?: string | null;
  company_whatsapp?: string | null;
  company_telegram?: string | null;
  /** Phase 7 (call center) — super_admin only, see canEditFinancials below. */
  call_center_working_hours?: IntakeWorkingHours | null;
  /** Phase 3.2 — the intake SLA window in minutes; super_admin only. */
  intake_sla_minutes?: number;
  /** P4.5 — operating settings (see system-settings.ts); super_admin only. */
  settings?: Partial<SystemSettings>;
}) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    // Financial/global knobs stay super_admin-only (`system_config.edit_financial`); the call
    // center number may also be set by a City Admin (`system_config.edit`) (pr.md Stage 1–2).
    const auth = await authorizeFor('system_config.edit');
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;
    const canEditFinancials = can(actor, 'system_config.edit_financial');

    const data: {
      anti_leakage_threshold_etb?: string;
      boost_cap_per_subcity?: number;
      call_center_phone?: string | null;
      company_whatsapp?: string | null;
      company_telegram?: string | null;
      call_center_working_hours?: Prisma.InputJsonValue | typeof Prisma.JsonNull;
      intake_sla_minutes?: number;
    } & Partial<Record<keyof SystemSettings, number>> = {};

    if (input.call_center_phone !== undefined) {
      const phone = (input.call_center_phone ?? '').trim();
      if (phone !== '' && !/^\+?[0-9][0-9\s-]{6,17}$/.test(phone)) {
        return { data: null, error: appError('VALIDATION_ERROR', 'Enter a valid call center phone number.') };
      }
      data.call_center_phone = phone === '' ? null : phone;
    }

    if (input.company_whatsapp !== undefined) {
      data.company_whatsapp = (input.company_whatsapp ?? '').trim() || null;
    }

    if (input.company_telegram !== undefined) {
      data.company_telegram = (input.company_telegram ?? '').trim() || null;
    }

    // Only a super_admin may change financial / global settings.
    if (canEditFinancials) {
      if (input.anti_leakage_threshold_etb !== undefined) {
        data.anti_leakage_threshold_etb = input.anti_leakage_threshold_etb;
      }
      if (input.settings) {
        const checked = validateSettingsPatch(input.settings, await getCurrentSystemConfig());
        if ('error' in checked) return { data: null, error: appError('VALIDATION_ERROR', checked.error) };
        Object.assign(data, checked.data);
      }
      if (input.boost_cap_per_subcity !== undefined) {
        if (!Number.isInteger(input.boost_cap_per_subcity) || input.boost_cap_per_subcity < 0) {
          return { data: null, error: appError('VALIDATION_ERROR', 'Boost cap must be a non-negative whole number.') };
        }
        data.boost_cap_per_subcity = input.boost_cap_per_subcity;
      }
      // The window `getIntakeSlaState` judges every inquiry and requirement
      // against (Phase 2.4). Bounded so a typo cannot make every row breached
      // (a few minutes) or none of them ever (years).
      if (input.intake_sla_minutes !== undefined) {
        if (
          !Number.isInteger(input.intake_sla_minutes) ||
          input.intake_sla_minutes < MIN_INTAKE_SLA_MINUTES ||
          input.intake_sla_minutes > MAX_INTAKE_SLA_MINUTES
        ) {
          return {
            data: null,
            error: appError(
              'VALIDATION_ERROR',
              `Intake SLA must be a whole number of minutes between ${MIN_INTAKE_SLA_MINUTES} and ${MAX_INTAKE_SLA_MINUTES}.`,
            ),
          };
        }
        data.intake_sla_minutes = input.intake_sla_minutes;
      }
      // Team-level shift hours (Phase 7, call center settings) — super_admin
      // only, same tier as the other global knobs above.
      if (input.call_center_working_hours !== undefined) {
        if (input.call_center_working_hours === null) {
          data.call_center_working_hours = Prisma.JsonNull;
        } else {
          if (!isValidWorkingHours(input.call_center_working_hours)) {
            return { data: null, error: appError('VALIDATION_ERROR', 'Enter valid working hours (timezone, HH:MM start/end, and at least one day).') };
          }
          data.call_center_working_hours = input.call_center_working_hours as unknown as Prisma.InputJsonValue;
        }
      }
    }

    // Append-only (§1.3): copy the current version's values and apply the
    // overrides as a NEW row, so the prior settings stay reproducible for any
    // historical calculation that referenced them. Audit-logged.
    const current = await getCurrentSystemConfig();
    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.systemConfiguration.create({
        data: {
          anti_leakage_threshold_etb: current.anti_leakage_threshold_etb,
          fomo_duration_days: current.fomo_duration_days,
          boost_cap_per_subcity: current.boost_cap_per_subcity,
          call_center_phone: current.call_center_phone,
          company_whatsapp: current.company_whatsapp,
          company_telegram: current.company_telegram,
          contact_attempt_ttl_hours: current.contact_attempt_ttl_hours,
          // Phase 2.4. Carried forward like every other column: this table is
          // append-only, so a field left out of this list is silently reset to
          // its schema default on the next settings edit.
          intake_sla_minutes: current.intake_sla_minutes,
          // Phase 2.9: carried forward for the same reason.
          requirement_expiry_days: current.requirement_expiry_days,
          intake_abandon_days: current.intake_abandon_days,
          call_center_working_hours: (current.call_center_working_hours ?? Prisma.JsonNull) as Prisma.InputJsonValue,
          // P4.5: carried forward like every other column (append-only table).
          ...Object.fromEntries(SYSTEM_SETTING_KEYS.map((k) => [k, current[k]])),
          ...data,
          created_by_id: actor.id,
        },
      });
      await tx.auditLog.create({
        data: {
          action: 'admin_override',
          entity_type: 'system_configuration',
          entity_id: row.id,
          actor_id: actor.id,
          old_value: {
            anti_leakage_threshold_etb: current.anti_leakage_threshold_etb.toString(),
            boost_cap_per_subcity: current.boost_cap_per_subcity,
            call_center_phone: current.call_center_phone,
            company_whatsapp: current.company_whatsapp,
            company_telegram: current.company_telegram,
            intake_sla_minutes: current.intake_sla_minutes,
            ...Object.fromEntries(SYSTEM_SETTING_KEYS.map((k) => [k, current[k].toString()])),
          },
          new_value: {
            anti_leakage_threshold_etb: row.anti_leakage_threshold_etb.toString(),
            boost_cap_per_subcity: row.boost_cap_per_subcity,
            call_center_phone: row.call_center_phone,
            company_whatsapp: row.company_whatsapp,
            company_telegram: row.company_telegram,
            intake_sla_minutes: row.intake_sla_minutes,
            ...Object.fromEntries(SYSTEM_SETTING_KEYS.map((k) => [k, row[k].toString()])),
          },
          note: 'Updated system configuration (new version)',
        },
      });
      return row;
    });

    invalidateSystemSettings();
    revalidatePath('/admin/system-config');
    revalidatePath('/admin/intake/settings');
    // §5.7 — anti-leakage threshold is read by public-web (getSystemConfig).

    return {
      data: {
        ...updated,
        anti_leakage_threshold_etb: updated.anti_leakage_threshold_etb.toString(),
        variance_tolerance_pct: updated.variance_tolerance_pct.toString(),
      },
      error: null
    };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
