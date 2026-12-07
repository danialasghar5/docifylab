import { PdfEngineError } from './errors.ts';

/** The parts of the Emscripten module we use. */
export interface QpdfModule {
  callMain(args: string[]): number;
  FS: {
    writeFile(path: string, data: Uint8Array): void;
    readFile(path: string): Uint8Array;
    unlink(path: string): void;
  };
}

type QpdfFactory = (opts: Record<string, unknown>) => Promise<QpdfModule>;

export interface QpdfConfig {
  /** Same-origin URL (browser) or file path (Node) of qpdf.wasm. */
  wasmUrl?: string;
  /**
   * The wasm bytes themselves. Use this when the sandbox's CSP blocks fetch (connect-src 'none'):
   * the caller loads the bytes some other way and hands them over.
   */
  wasmBinary?: ArrayBuffer | Uint8Array;
  /** Loads the factory. Default: `import('@neslinesli93/qpdf-wasm')`. */
  loadFactory?: () => Promise<QpdfFactory>;
}

let config: QpdfConfig | null = null;
let instance: Promise<QpdfModule> | null = null;
/** qpdf's console output for the current call (the module binds console.* at creation time). */
let sink: string[] | null = null;
let fileCounter = 0;

export function configureQpdf(next: QpdfConfig): void {
  config = { ...config, ...next };
  instance = null;
}

async function defaultFactory(): Promise<QpdfFactory> {
  const mod = (await import('@neslinesli93/qpdf-wasm')) as unknown as {
    default?: QpdfFactory;
  } & QpdfFactory;
  return mod.default ?? mod;
}

function getQpdf(): Promise<QpdfModule> {
  if (!config || (!config.wasmUrl && !config.wasmBinary)) {
    return Promise.reject(
      new PdfEngineError(
        'NOT_CONFIGURED',
        'qpdf is not configured. Call configureQpdf({ wasmUrl }).',
      ),
    );
  }
  if (!instance) {
    const cfg = config;
    instance = (async () => {
      const factory = await (cfg.loadFactory ?? defaultFactory)();
      // The module captures console.log/error when it is created; route them through `sink` so
      // each call can collect qpdf's messages.
      const original = { log: console.log, error: console.error };
      const route =
        (fallback: (...a: unknown[]) => void) =>
        (...args: unknown[]) => {
          if (sink) sink.push(args.map(String).join(' '));
          else fallback(...args);
        };
      console.log = route(original.log);
      console.error = route(original.error);
      try {
        return await factory({
          noInitialRun: true,
          ...(cfg.wasmUrl ? { locateFile: () => cfg.wasmUrl } : {}),
          ...(cfg.wasmBinary ? { wasmBinary: cfg.wasmBinary } : {}),
        });
      } finally {
        console.log = original.log;
        console.error = original.error;
      }
    })();
    instance.catch(() => {
      instance = null;
    });
  }
  return instance;
}

interface RunResult {
  code: number;
  messages: string[];
  output: Uint8Array | null;
}

/**
 * Runs qpdf with `input` written to a temp file. In args, "{in}" and "{out}" are replaced with the
 * temp paths. Exit codes: 0 ok, 2 error, 3 warnings (output still written).
 */
async function run(input: Uint8Array, args: string[], wantOutput: boolean): Promise<RunResult> {
  const q = await getQpdf();
  const id = ++fileCounter;
  const inPath = `/in-${id}.pdf`;
  const outPath = `/out-${id}.pdf`;
  q.FS.writeFile(inPath, input);
  const messages: string[] = [];
  sink = messages;
  let code: number;
  try {
    code = q.callMain(args.map((a) => a.replace('{in}', inPath).replace('{out}', outPath)));
  } catch (err) {
    // An abort leaves the module unusable; start fresh next time.
    instance = null;
    throw new PdfEngineError('QPDF_FAILED', `qpdf stopped unexpectedly: ${String(err)}`);
  } finally {
    sink = null;
    try {
      q.FS.unlink(inPath);
    } catch {}
  }
  let output: Uint8Array | null = null;
  if (wantOutput && (code === 0 || code === 3)) {
    try {
      output = q.FS.readFile(outPath).slice();
      q.FS.unlink(outPath);
    } catch {
      output = null;
    }
  }
  return { code, messages, output };
}

function failure(res: RunResult, what: string): PdfEngineError {
  const detail = res.messages
    .join(' ')
    .replace(/\/(in|out)-\d+\.pdf:?\s*/g, '')
    .trim();
  return new PdfEngineError(
    'QPDF_FAILED',
    `${what} failed${detail ? `: ${detail}` : '. The file may be damaged.'}`,
  );
}

/**
 * True when the trailer (or cross-reference stream) has an /Encrypt entry. Scanned directly
 * because qpdf 12's --is-encrypted needs the password to open the file first.
 */
export function isEncrypted(bytes: Uint8Array): boolean {
  // Trailer and xref-stream dictionaries are never compressed, so a byte scan finds them.
  const text = new TextDecoder('latin1').decode(bytes);
  return /\/Encrypt\s*(?:\d+\s+\d+\s+R|<<)/.test(text);
}

export type PasswordCheck = 'not-encrypted' | 'correct' | 'incorrect';

/**
 * qpdf --requires-password exits 3 when the given password opens an encrypted file, 0 when a
 * password is still required (the given one is wrong), and 2 for an unencrypted file (which
 * isEncrypted rules out first). Anything other than 3 is treated as a wrong password.
 */
export async function checkPassword(bytes: Uint8Array, password: string): Promise<PasswordCheck> {
  if (!isEncrypted(bytes)) return 'not-encrypted';
  const res = await run(bytes, [`--password=${password}`, '--requires-password', '{in}'], false);
  return res.code === 3 ? 'correct' : 'incorrect';
}

export interface Permissions {
  /** Default "full". */
  print?: 'full' | 'low' | 'none';
  /** Changing page content. Default true. */
  modify?: boolean;
  /** Copying text and images. Default true. */
  extract?: boolean;
  /** Comments and form filling. Default true. */
  annotate?: boolean;
  /** Filling existing form fields (allowed even when annotate is false). Default true. */
  fillForms?: boolean;
  /** Inserting, rotating and deleting pages. Default true. */
  assemble?: boolean;
}

export interface ProtectOptions {
  /** Needed to open the file. May be empty to only restrict permissions. */
  userPassword: string;
  /** Needed to change permissions. Required when any permission is restricted. */
  ownerPassword?: string;
  permissions?: Permissions;
}

export function hasRestrictions(p: Permissions | undefined): boolean {
  if (!p) return false;
  return (
    (p.print !== undefined && p.print !== 'full') ||
    p.modify === false ||
    p.extract === false ||
    p.annotate === false ||
    p.fillForms === false ||
    p.assemble === false
  );
}

export function buildEncryptArgs(opts: ProtectOptions): string[] {
  const restricted = hasRestrictions(opts.permissions);
  const owner = opts.ownerPassword ?? '';
  if (opts.userPassword === '' && owner === '') {
    throw new PdfEngineError('INVALID_OPTION', 'Enter a password to protect the PDF.');
  }
  if (restricted && owner === '') {
    throw new PdfEngineError(
      'INVALID_OPTION',
      'Set an owner password to restrict printing, copying or editing. Without it anyone can lift the restrictions.',
    );
  }
  if (restricted && owner === opts.userPassword) {
    throw new PdfEngineError(
      'INVALID_OPTION',
      'Use a different owner password. If it matches the open password, the restrictions have no effect.',
    );
  }
  const p = opts.permissions ?? {};
  const yn = (v: boolean | undefined) => (v === false ? 'n' : 'y');
  // An empty owner password would let anyone change permissions; when there are no
  // restrictions, reuse the user password so qpdf does not reject the file as insecure.
  return [
    '--encrypt',
    `--user-password=${opts.userPassword}`,
    `--owner-password=${owner === '' ? opts.userPassword : owner}`,
    '--bits=256',
    `--print=${p.print ?? 'full'}`,
    `--modify-other=${yn(p.modify)}`,
    `--extract=${yn(p.extract)}`,
    `--annotate=${yn(p.annotate)}`,
    `--form=${yn(p.fillForms)}`,
    `--assemble=${yn(p.assemble)}`,
    '--',
  ];
}

/** Encrypts with AES-256 (PDF 2.0 / R6 security handler). */
export async function protect(bytes: Uint8Array, opts: ProtectOptions): Promise<Uint8Array> {
  const args = buildEncryptArgs(opts);
  if (isEncrypted(bytes)) {
    throw new PdfEngineError(
      'ENCRYPTED',
      'This PDF already has a password. Unlock it first, then protect it again.',
    );
  }
  const res = await run(bytes, ['{in}', ...args, '{out}'], true);
  if (!res.output) throw failure(res, 'Adding the password');
  return res.output;
}

/**
 * Removes encryption from a PDF the user can open: with its open password, or with no password
 * when the file only carries owner restrictions.
 */
export async function unlock(bytes: Uint8Array, password = ''): Promise<Uint8Array> {
  const check = await checkPassword(bytes, password);
  if (check === 'not-encrypted') {
    throw new PdfEngineError(
      'NOT_ENCRYPTED',
      'This PDF has no password or restrictions to remove.',
    );
  }
  if (check === 'incorrect') {
    throw password === ''
      ? new PdfEngineError(
          'PASSWORD_REQUIRED',
          'This PDF needs its password to open. Enter it to continue.',
        )
      : new PdfEngineError(
          'WRONG_PASSWORD',
          'That password is not correct for this PDF. Try again.',
        );
  }
  const res = await run(bytes, [`--password=${password}`, '--decrypt', '{in}', '{out}'], true);
  if (!res.output) throw failure(res, 'Removing the password');
  return res.output;
}

/**
 * Lossless rewrite: object streams, flate recompression at level 9, unreferenced objects and
 * unused page resources dropped. Returns the input unchanged if the result is not smaller.
 */
export async function optimizeLossless(bytes: Uint8Array): Promise<Uint8Array> {
  const res = await run(
    bytes,
    [
      '{in}',
      '--object-streams=generate',
      '--compress-streams=y',
      '--recompress-flate',
      '--compression-level=9',
      '--remove-unreferenced-resources=yes',
      '{out}',
    ],
    true,
  );
  if (!res.output) {
    if (isEncrypted(bytes)) {
      throw new PdfEngineError(
        'ENCRYPTED',
        'This PDF is password-protected. Unlock it first, then try again.',
      );
    }
    throw failure(res, 'Optimising');
  }
  return res.output.byteLength < bytes.byteLength ? res.output : bytes;
}
