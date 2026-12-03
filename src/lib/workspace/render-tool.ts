/**
 * PDF to JPG and PDF to PNG share this: the format is the only difference.
 * Pair with src/components/RenderPagesTool.astro, which renders the options form.
 */
import { formatBytes } from '../bytes';
import type { RasterFormat } from '../pdf';
import { fileBytes } from './pdf-client';
import { checkSelection, imagesZipName, pagesWord, renderOptionsFrom } from './pdf-options';
import { setupTool } from './tool';
import { bindReveal, callPlain, watchPageCount } from './ui';

const MIME: Record<RasterFormat, string> = { jpeg: 'image/jpeg', png: 'image/png' };
const LABEL: Record<RasterFormat, string> = { jpeg: 'JPG', png: 'PNG' };

export function setupRenderTool(format: RasterFormat): void {
  bindReveal();
  const pageCount = watchPageCount(document.querySelector<HTMLElement>('[data-page-count]'));

  setupTool({
    async run([file], { progress, options }) {
      const opts = renderOptionsFrom(options, format);
      const count = pageCount();
      if (opts.pages && count !== null) checkSelection(opts.pages, count);
      const pages = await callPlain(
        'renderPages',
        [await fileBytes(file!), { ...opts, fileName: file!.name }],
        progress,
      );
      const total = pages.reduce((s, p) => s + p.bytes.byteLength, 0);
      const first = pages[0]!;
      return {
        title:
          pages.length === 1
            ? `Converted page ${first.page} to ${LABEL[format]}`
            : `Converted ${pagesWord(pages.length)} to ${LABEL[format]}`,
        detail: `${opts.dpi} DPI · ${first.width} × ${first.height} px${pages.length > 1 ? ' (first page)' : ''} · ${formatBytes(total)}`,
        files: pages.map((p) => ({ name: p.name, bytes: p.bytes, type: MIME[format] })),
        zipName: imagesZipName(file!.name, format),
      };
    },
  });
}
