import { z } from 'zod';

/**
 * Boundary schemas for money-moving Server Actions (P5.4).
 *
 * Money is a decimal STRING that matches the column's `Decimal(15,2)` exactly: at most 13 integer
 * digits and at most two fractional digits. Nothing here goes through `Number`, so a 0.1 + 0.2
 * style drift cannot reach the database, and a value with a third decimal is rejected instead of
 * being silently rounded. Each schema is checked before any SQL runs, so a bad request returns a
 * field-level message rather than a raw SQL error code.
 */

const MONEY_RE = /^-?\d{1,13}(\.\d{1,2})?$/;
const FRACTION_RE = /^(0|1)(\.\d{1,4})?$|^\.\d{1,4}$/;

const reasonText = (label: string, min = 1, max = 1000) =>
  z
    .string({ required_error: `${label} is required`, invalid_type_error: `${label} is required` })
    .trim()
    .min(min, min <= 1 ? `${label} is required` : `${label} must be at least ${min} characters`)
    .max(max, `${label} cannot exceed ${max} characters`);

export const uuidField = (label: string) =>
  z
    .string({ required_error: `${label} is required`, invalid_type_error: `${label} is required` })
    .uuid(`${label} is not a valid id`);

function isZeroMoney(s: string): boolean {
  return /^-?0*(\.0*)?$/.test(s);
}

/**
 * A money amount as a decimal string. Accepts a string or a finite number, and returns the
 * canonical two-decimal string ("12.5" → "12.50"). `signed` allows a negative value (a ledger
 * adjustment); `allowZero` allows 0.
 */
export function moneyAmount(label: string, opts: { signed?: boolean; allowZero?: boolean } = {}) {
  return z
    .union([z.string(), z.number()], {
      required_error: `${label} is required`,
      invalid_type_error: `${label} must be an amount`,
    })
    .transform((v, ctx) => {
      if (typeof v === 'number' && !Number.isFinite(v)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${label} must be a valid amount` });
        return z.NEVER;
      }
      const s = (typeof v === 'number' ? String(v) : v).trim();
      if (!MONEY_RE.test(s)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: /\.\d{3,}/.test(s)
            ? `${label} can have at most 2 decimal places`
            : `${label} must be a valid amount (up to 13 digits, 2 decimals)`,
        });
        return z.NEVER;
      }
      if (s.startsWith('-') && !opts.signed) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${label} cannot be negative` });
        return z.NEVER;
      }
      if (!opts.allowZero && isZeroMoney(s)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: opts.signed ? `${label} cannot be zero` : `${label} must be greater than zero`,
        });
        return z.NEVER;
      }
      const [int, frac = ''] = s.replace(/^-/, '').split('.');
      const body = `${int.replace(/^0+(?=\d)/, '')}.${frac.padEnd(2, '0')}`;
      return s.startsWith('-') && !isZeroMoney(s) ? `-${body}` : body;
    });
}

/** A fraction between 0 and 1 with up to four decimals ("0.0500" is 5%). Returned as a string. */
export function fractionField(label: string) {
  return z
    .string({ required_error: `${label} is required`, invalid_type_error: `${label} must be a fraction` })
    .trim()
    .refine((s) => FRACTION_RE.test(s) && Number(s) <= 1, {
      message: `${label} must be a fraction between 0 and 1 with at most 4 decimals`,
    });
}

const paymentChannelSchema = z.enum(['bank_transfer', 'telebirr', 'chapa', 'cash', 'wallet'], {
  errorMap: () => ({ message: 'Choose a valid payment channel' }),
});
const contractTypeSchema = z.enum(['rental', 'sale'], { errorMap: () => ({ message: 'Choose rental or sale' }) });
const commissionListingSourceSchema = z.enum(
  ['owner_self_listed', 'subcity_admin_sourced', 'standard_broker_sourced', 'verified_broker_sourced', 'premium_broker_sourced'],
  { errorMap: () => ({ message: 'Choose a valid listing source' }) },
);

// ── Finance ─────────────────────────────────────────────────────────────────

export const requestAdjustmentSchema = z.object({
  transactionId: uuidField('Deal'),
  amount: moneyAmount('Adjustment amount', { signed: true }),
  recipient_id: uuidField('Recipient').optional(),
  reason: reasonText('A reason'),
});

export const approveVarianceExceptionSchema = z.object({
  transactionId: uuidField('Deal'),
  reason: reasonText('A justification'),
});

const DATE_RE = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2})?)?$/;

export const submitCommissionPaymentSchema = z.object({
  payoutId: uuidField('Commission'),
  payment_channel: paymentChannelSchema,
  payment_reference: reasonText('A payment transaction reference', 1, 100),
  payment_date: z
    .string({ required_error: 'Enter a valid payment date', invalid_type_error: 'Enter a valid payment date' })
    .trim()
    .refine((s) => DATE_RE.test(s) && !Number.isNaN(new Date(s).getTime()), { message: 'Enter a valid payment date' })
    .refine((s) => new Date(s).getTime() <= Date.now(), { message: 'Payment date cannot be in the future' }),
  remarks: z.string().trim().max(1000, 'Remarks cannot exceed 1000 characters').optional(),
});

export const confirmCommissionPaidSchema = z.object({ payoutId: uuidField('Commission') });

// ── Payouts ─────────────────────────────────────────────────────────────────

export const settlePayoutSchema = z.object({
  payoutId: uuidField('Payout'),
  bankReferenceId: reasonText('Bank reference ID', 1, 100),
});

export const rejectPayoutSchema = z.object({
  payoutId: uuidField('Payout'),
  reason: reasonText('A rejection reason'),
});

export const approvePayoutSchema = z.object({
  payoutIds: z.array(uuidField('Payout'), { required_error: 'Select at least one payout' }).min(1, 'Select at least one payout').max(200, 'Approve at most 200 payouts at a time'),
});

// ── Commission rules ────────────────────────────────────────────────────────

const splitShape = {
  contractType: contractTypeSchema,
  listingSource: commissionListingSourceSchema,
  totalCommissionPct: fractionField('Total commission'),
  companyPct: fractionField('Company share'),
  cityPct: fractionField('City share'),
  subcityPct: fractionField('Sub-city share'),
  brokerPct: fractionField('Broker share'),
};

/** Total must be above 0 and the four shares must sum to exactly 1. */
function checkSplit(v: { totalCommissionPct: string; companyPct: string; cityPct: string; subcityPct: string; brokerPct: string }, ctx: z.RefinementCtx) {
  // Integer arithmetic on ten-thousandths: no float drift in the sum.
  const units = (s: string) => {
    const [i = '0', f = ''] = s.split('.');
    return Number(i || '0') * 10000 + Number(f.padEnd(4, '0'));
  };
  if (units(v.totalCommissionPct) <= 0) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['totalCommissionPct'], message: 'Total commission must be a fraction between 0 and 1 (e.g. 0.05 = 5%).' });
  }
  const sum = units(v.companyPct) + units(v.cityPct) + units(v.subcityPct) + units(v.brokerPct);
  if (sum !== 10000) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['companyPct'], message: `Split fractions must sum to exactly 1.0000 (got ${(sum / 10000).toFixed(4)}).` });
  }
}

export const createCommissionRuleSchema = z
  .object({ cityId: uuidField('City').nullable().optional(), ...splitShape })
  .superRefine(checkSplit);

export const proposeCommissionOverrideSchema = z
  .object({ ...splitShape, reason: z.string().trim().max(1000, 'Reason cannot exceed 1000 characters').optional() })
  .superRefine(checkSplit);

// ── Boost ───────────────────────────────────────────────────────────────────

export const boostPackageSchema = z.object({
  label: reasonText('A label', 1, 80),
  duration_days: z
    .number({ required_error: 'Duration is required', invalid_type_error: 'Duration must be a number of days' })
    .int('Duration must be a whole number of days')
    .min(1, 'Duration must be a positive number of days')
    .max(3650, 'Duration cannot exceed 3650 days'),
  price_etb: moneyAmount('Price'),
  sort_order: z.number().int('Sort order must be a whole number').min(0).max(10000).optional(),
});

export const boostRequestIdSchema = z.object({ id: uuidField('Boost request') });

export const rejectBoostRequestSchema = z.object({
  id: uuidField('Boost request'),
  reason: z.string().trim().max(1000, 'Reason cannot exceed 1000 characters').optional(),
});

// ── Disputes ────────────────────────────────────────────────────────────────

export const raiseDisputeSchema = z.object({
  subjectType: z.enum(['deal', 'payout'], { errorMap: () => ({ message: 'A dispute can be raised on a deal or a payout' }) }),
  subjectId: uuidField('Subject'),
  reason: reasonText('A reason', 5, 2000),
});

export const resolveDisputeSchema = z.object({
  disputeId: uuidField('Dispute'),
  resolution: z.enum(
    ['refunded_to_tenant', 'released_to_platform', 'split', 'no_action', 'payout_released', 'payout_rejected'],
    { errorMap: () => ({ message: 'Choose a valid resolution' }) },
  ),
  note: reasonText('A resolution note', 1, 2000),
  splits: z
    .object({
      tenant: moneyAmount('Tenant share', { allowZero: true }).optional(),
      platform: moneyAmount('Platform share', { allowZero: true }).optional(),
    })
    .optional(),
});
