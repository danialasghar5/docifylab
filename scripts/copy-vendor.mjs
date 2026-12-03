// Copies browser assets that libraries fetch at runtime into public/vendor,
// so the site serves them itself (the workspace CSP only allows 'self').
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const out = new URL('../public/vendor/', import.meta.url).pathname;
const pdfjs = dirname(require.resolve('pdfjs-dist/package.json'));
const qpdf = dirname(require.resolve('@neslinesli93/qpdf-wasm/package.json'));

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'pdfjs'), { recursive: true });
mkdirSync(join(out, 'qpdf'), { recursive: true });
cpSync(join(pdfjs, 'build/pdf.worker.min.mjs'), join(out, 'pdfjs/pdf.worker.min.mjs'));
for (const dir of ['standard_fonts', 'cmaps', 'wasm', 'iccs']) {
  cpSync(join(pdfjs, dir), join(out, 'pdfjs', dir), { recursive: true });
}
cpSync(join(qpdf, 'dist/qpdf.wasm'), join(out, 'qpdf/qpdf.wasm'));
console.log('vendor assets copied to public/vendor');
