export class ApiClientError extends Error {
  public status: number;
  public statusText: string;
  public trackingId?: string;
  public payload?: unknown;

  constructor(status: number, statusText: string, message?: string, trackingId?: string, payload?: unknown) {
    super(message || `API Error: ${status} ${statusText}`);
    this.name = 'ApiClientError';
    this.status = status;
    this.statusText = statusText;
    this.trackingId = trackingId;
    this.payload = payload;

    // Maintains proper stack trace for where our error was thrown (only available on V8)
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, ApiClientError);
    }
  }
}
