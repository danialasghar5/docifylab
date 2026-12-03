/**
 * Error type shared by every engine module. `code` is stable and meant for the UI to branch on;
 * `message` is user-facing copy (plain, says what happened and what to do).
 */
export type PdfErrorCode =
  | 'INVALID_RANGE'
  | 'INVALID_PDF'
  | 'ENCRYPTED'
  | 'PASSWORD_REQUIRED'
  | 'WRONG_PASSWORD'
  | 'NOT_ENCRYPTED'
  | 'UNSUPPORTED_IMAGE'
  | 'INVALID_OPTION'
  | 'NOT_CONFIGURED'
  | 'QPDF_FAILED'
  | 'EMPTY_INPUT';

export class PdfEngineError extends Error {
  readonly code: PdfErrorCode;
  constructor(code: PdfErrorCode, message: string) {
    super(message);
    this.name = 'PdfEngineError';
    this.code = code;
  }
}

/** Plain-object form for crossing a postMessage boundary (custom Error fields do not survive). */
export interface SerializedError {
  code: PdfErrorCode | 'UNKNOWN';
  message: string;
}

export function serializeError(err: unknown): SerializedError {
  if (err instanceof PdfEngineError) return { code: err.code, message: err.message };
  if (err instanceof Error) return { code: 'UNKNOWN', message: err.message };
  return { code: 'UNKNOWN', message: String(err) };
}

/** Progress callback: `done` of `total` units, with a short label such as "Page 3 of 12". */
export type ProgressFn = (done: number, total: number, label: string) => void;
