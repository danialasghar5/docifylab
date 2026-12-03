import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import { PdfEngineError } from './errors.ts';
import { inspectPdf } from './inspect.ts';
import { configurePdfJs } from './pdfjs.ts';
import {
  buildEncryptArgs,
  checkPassword,
  configureQpdf,
  isEncrypted,
  optimizeLossless,
  protect,
  unlock,
} from './qpdf.ts';
import { textPdf } from './test-fixtures.ts';
import { extractText } from './text.ts';

const require = createRequire(import.meta.url);

beforeAll(() => {
  configureQpdf({ wasmUrl: require.resolve('@neslinesli93/qpdf-wasm/dist/qpdf.wasm') });
  configurePdfJs({ load: () => import('pdfjs-dist/legacy/build/pdf.mjs') });
});

describe('buildEncryptArgs', () => {
  it('uses AES-256 and allows everything by default', () => {
    const args = buildEncryptArgs({ userPassword: 'u' });
    expect(args).toContain('--bits=256');
    expect(args).toContain('--print=full');
    expect(args).toContain('--owner-password=u');
  });
  it('requires an owner password for restrictions', () => {
    expect(() => buildEncryptArgs({ userPassword: 'u', permissions: { print: 'none' } })).toThrow(
      /owner password/,
    );
    expect(() =>
      buildEncryptArgs({ userPassword: 'u', ownerPassword: 'u', permissions: { extract: false } }),
    ).toThrow(/different owner password/);
  });
  it('rejects no passwords at all', () => {
    expect(() => buildEncryptArgs({ userPassword: '' })).toThrow(/Enter a password/);
  });
});

describe('qpdf (WASM in Node)', () => {
  it('protects with AES-256 and unlocks with the right password', async () => {
    const plain = await textPdf(['Secret page one', 'Secret page two']);
    expect(isEncrypted(plain)).toBe(false);
    const enc = await protect(plain, { userPassword: 'open sesame', ownerPassword: 'owner-1' });
    expect(isEncrypted(enc)).toBe(true);
    expect(new TextDecoder('latin1').decode(enc)).toMatch(/\/V 5/); // AES-256 security handler

    const report = await inspectPdf(enc);
    expect(report.needsPassword).toBe(true);
    expect(await checkPassword(enc, 'open sesame')).toBe('correct');
    expect(await checkPassword(enc, 'nope')).toBe('incorrect');

    const dec = await unlock(enc, 'open sesame');
    expect(isEncrypted(dec)).toBe(false);
    const text = await extractText(dec);
    expect(text.pages.map((p) => p.text)).toEqual(['Secret page one', 'Secret page two']);
  });

  it('reports a wrong password distinctly', async () => {
    const enc = await protect(await textPdf(['x y z']), { userPassword: 'right' });
    await expect(unlock(enc, 'wrong')).rejects.toMatchObject({ code: 'WRONG_PASSWORD' });
    await expect(unlock(enc)).rejects.toMatchObject({ code: 'PASSWORD_REQUIRED' });
  });

  it('removes owner-only restrictions without a password', async () => {
    const enc = await protect(await textPdf(['restricted']), {
      userPassword: '',
      ownerPassword: 'owner',
      permissions: { print: 'none', extract: false },
    });
    const report = await inspectPdf(enc);
    expect(report.encrypted).toBe(true);
    expect(report.needsPassword).toBe(false);
    const dec = await unlock(enc);
    expect(isEncrypted(dec)).toBe(false);
  });

  it('refuses to unlock a file that is not encrypted', async () => {
    await expect(unlock(await textPdf(['plain']), 'x')).rejects.toMatchObject({
      code: 'NOT_ENCRYPTED',
    });
  });

  it('refuses to protect an already encrypted file', async () => {
    const enc = await protect(await textPdf(['a']), { userPassword: 'a' });
    await expect(protect(enc, { userPassword: 'b' })).rejects.toBeInstanceOf(PdfEngineError);
  });

  it('optimises losslessly and never grows the file', async () => {
    const src = await textPdf(
      Array.from({ length: 30 }, (_, i) => `Marker ${i + 1}`),
      {
        objectStreams: false,
      },
    );
    const out = await optimizeLossless(src);
    expect(out.byteLength).toBeLessThanOrEqual(src.byteLength);
    const text = await extractText(out);
    expect(text.pages[29]?.text).toBe('Marker 30');
  });

  it('fails clearly on garbage input', async () => {
    await expect(optimizeLossless(new TextEncoder().encode('not a pdf'))).rejects.toMatchObject({
      code: 'QPDF_FAILED',
    });
  });
});
