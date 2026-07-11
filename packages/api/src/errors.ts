export type AppErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VALIDATION_ERROR'
  | 'CONFLICT'
  | 'INTERNAL'
  | 'COMMISSION_SPLIT_INVALID'
  | 'OWNERSHIP_NOT_VERIFIED'
  | 'IDENTITY_NOT_VERIFIED'
  | 'LEAD_VELOCITY_EXCEEDED'
  | 'LISTING_NOT_ACTIVE'
  | 'TRANSACTION_EXISTS'
  | 'PAYOUT_SELF_APPROVAL'
  | 'BROKER_COMPLIANCE_BLOCKED'
  | 'SUBCITY_MISMATCH'
  | 'BOOST_CAP_REACHED'
  // Financial actions require an in-session password re-entry (§6.7).
  | 'REAUTH_REQUIRED'
  // Actor's role assignment is BLOCKED/REVOKED — excluded from new work (§0.1).
  | 'ASSIGNMENT_BLOCKED'
  // Admin role exists but has no city profile row yet — feature should be hidden.
  | 'NO_CITY_ASSIGNMENT';

export interface AppError {
  code: AppErrorCode;
  message: string;
  status: 400 | 401 | 403 | 404 | 409 | 422 | 429 | 500;
}

export type ServerActionResult<T> = 
  | { data: T; error: null }
  | { data: null; error: AppError };

const STATUS_MAP: Record<AppErrorCode, AppError['status']> = {
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VALIDATION_ERROR: 422,
  CONFLICT: 409,
  INTERNAL: 500,
  COMMISSION_SPLIT_INVALID: 422,
  OWNERSHIP_NOT_VERIFIED: 422,
  IDENTITY_NOT_VERIFIED: 422,
  LEAD_VELOCITY_EXCEEDED: 429,
  LISTING_NOT_ACTIVE: 409,
  TRANSACTION_EXISTS: 409,
  PAYOUT_SELF_APPROVAL: 403,
  BROKER_COMPLIANCE_BLOCKED: 403,
  SUBCITY_MISMATCH: 403,
  BOOST_CAP_REACHED: 409,
  REAUTH_REQUIRED: 403,
  ASSIGNMENT_BLOCKED: 403,
  NO_CITY_ASSIGNMENT: 404,
};

export function appError(code: AppErrorCode, message?: string): AppError {
  return {
    code,
    message: message ?? code.toLowerCase().replace(/_/g, ' '),
    status: STATUS_MAP[code],
  };
}

export function ok<T>(data: T): ServerActionResult<T> {
  return { data, error: null };
}

export function err(code: AppErrorCode, message?: string): ServerActionResult<never> {
  return { data: null, error: appError(code, message) };
}
