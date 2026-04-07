export class AppError extends Error {
  status: number;

  details?: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export function assert(condition: unknown, status: number, message: string, details?: unknown): asserts condition {
  if (!condition) {
    throw new AppError(status, message, details);
  }
}
