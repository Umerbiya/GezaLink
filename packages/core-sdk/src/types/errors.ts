/**
 * Custom error type thrown by safeParseBody.
 * Carries a 400 status code and a flat map of field → error message.
 */
export class ValidationError extends Error {
  public readonly status: number = 400;
  public readonly details: Record<string, string>;

  constructor(details: Record<string, string>) {
    super('Validation error');
    this.details = details;
    // Set the prototype explicitly (required when extending built‑ins in TS).
    Object.setPrototypeOf(this, ValidationError.prototype);
  }
}

/**
 * Thrown when an operation requires a role the current session does not have.
 */
export class UnauthorizedError extends Error {
  public readonly status: number = 403;

  constructor(message: string) {
    super(message);
    this.name = 'UnauthorizedError';
    Object.setPrototypeOf(this, UnauthorizedError.prototype);
  }
}

/**
 * Custom operational error thrown when a document cryptographic hash collides
 * with an existing asset verification ledger entry.
 */
export class DuplicateDocumentAssetError extends Error {
  constructor() {
    super(
      'Fraud Alert: This legal asset document certificate has already been registered inside the platform ecosystem.'
    );
    this.name = 'DuplicateDocumentAssetError';
    Object.setPrototypeOf(this, DuplicateDocumentAssetError.prototype);
  }
}
