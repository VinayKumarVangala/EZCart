/** Expected failure with a stable machine-readable code; the gateway maps it to HTTP. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}
export const notFound = (what: string) => new AppError(404, 'not_found', `${what} not found`);
export const conflict = (code: string, message: string, details?: unknown) => new AppError(409, code, message, details);
export const forbidden = (message = 'You do not have access to this resource') => new AppError(403, 'forbidden', message);
export const invalid = (message: string, details?: unknown) => new AppError(400, 'invalid_request', message, details);
