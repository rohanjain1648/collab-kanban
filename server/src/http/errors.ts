import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import type { ApiErrorBody } from '../../../shared/types.js';

/** An error with an HTTP status and a stable machine-readable code, rendered as { error: { code, message } }. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

interface BodyParserError {
  type: string;
  status: number;
}

function isBodyParserError(error: unknown): error is BodyParserError {
  return typeof error === 'object' && error !== null && 'type' in error && 'status' in error;
}

function describeZodError(error: ZodError): string {
  return error.issues
    .map((issue) => (issue.path.length > 0 ? `${issue.path.join('.')}: ${issue.message}` : issue.message))
    .join('; ');
}

function toErrorResponse(error: unknown): { status: number; body: ApiErrorBody } {
  if (error instanceof HttpError) {
    const body: ApiErrorBody = { error: { code: error.code, message: error.message } };
    if (error.details !== undefined) body.error.details = error.details;
    return { status: error.status, body };
  }
  if (error instanceof ZodError) {
    return {
      status: 400,
      body: { error: { code: 'VALIDATION_ERROR', message: describeZodError(error), details: error.issues } },
    };
  }
  if (isBodyParserError(error)) {
    if (error.type === 'entity.parse.failed') {
      return { status: 400, body: { error: { code: 'INVALID_JSON', message: 'Request body is not valid JSON.' } } };
    }
    if (error.type === 'entity.too.large') {
      return { status: 413, body: { error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large.' } } };
    }
    return { status: 400, body: { error: { code: 'BAD_REQUEST', message: 'The request could not be read.' } } };
  }
  return { status: 500, body: { error: { code: 'INTERNAL_ERROR', message: 'Something went wrong on our side.' } } };
}

export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  const { status, body } = toErrorResponse(error);
  if (status >= 500) console.error(`[api] ${req.method} ${req.originalUrl} failed:`, error);
  if (res.headersSent) {
    res.end();
    return;
  }
  res.status(status).json(body);
};

export const notFoundHandler: RequestHandler = (req, res) => {
  const body: ApiErrorBody = { error: { code: 'NOT_FOUND', message: `No route for ${req.method} ${req.originalUrl}` } };
  res.status(404).json(body);
};
