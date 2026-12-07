/**
 * Loose readers over pdf-lib's low-level object model. Real-world PDFs put the wrong type in
 * places, so these never throw: a value of the wrong kind reads as null.
 */
import {
  decodePDFRawStream,
  PDFArray,
  PDFBool,
  type PDFContext,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNumber,
  type PDFObject,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
} from 'pdf-lib';

export function resolve(ctx: PDFContext, o: PDFObject | undefined): PDFObject | undefined {
  if (o instanceof PDFRef) {
    try {
      return ctx.lookup(o);
    } catch {
      return undefined;
    }
  }
  return o;
}

export function get(ctx: PDFContext, d: PDFDict | undefined, key: string): PDFObject | undefined {
  return d ? resolve(ctx, d.get(PDFName.of(key))) : undefined;
}

export function dict(ctx: PDFContext, d: PDFDict | undefined, key: string): PDFDict | undefined {
  const v = get(ctx, d, key);
  if (v instanceof PDFDict) return v;
  if (v instanceof PDFStream) return v.dict;
  return undefined;
}

export function arr(ctx: PDFContext, d: PDFDict | undefined, key: string): PDFObject[] | undefined {
  const v = get(ctx, d, key);
  return v instanceof PDFArray ? v.asArray() : undefined;
}

/** Name without the slash, with #xx escapes decoded. */
export function nameOf(o: PDFObject | undefined): string | null {
  if (!(o instanceof PDFName)) return null;
  return o
    .asString()
    .slice(1)
    .replace(/#([0-9a-fA-F]{2})/g, (_, h: string) => String.fromCharCode(Number.parseInt(h, 16)));
}

export function name(ctx: PDFContext, d: PDFDict | undefined, key: string): string | null {
  return nameOf(get(ctx, d, key));
}

export function textOf(o: PDFObject | undefined): string | null {
  if (o instanceof PDFString || o instanceof PDFHexString) {
    try {
      return o.decodeText();
    } catch {
      return null;
    }
  }
  return null;
}

export function text(ctx: PDFContext, d: PDFDict | undefined, key: string): string | null {
  return textOf(get(ctx, d, key));
}

export function num(ctx: PDFContext, d: PDFDict | undefined, key: string): number | null {
  const v = get(ctx, d, key);
  return v instanceof PDFNumber ? v.asNumber() : null;
}

export function bool(ctx: PDFContext, d: PDFDict | undefined, key: string): boolean | null {
  const v = get(ctx, d, key);
  return v instanceof PDFBool ? v.asBoolean() : null;
}

export function has(d: PDFDict | undefined, key: string): boolean {
  return !!d && d.has(PDFName.of(key));
}

/** A stream's decoded bytes, or null when its filter isn't supported. */
export function streamBytes(o: PDFObject | undefined): Uint8Array | null {
  try {
    if (o instanceof PDFRawStream) return decodePDFRawStream(o).decode();
    if (o instanceof PDFStream) return o.getContents();
  } catch {
    return null;
  }
  return null;
}

/** "12 0 R" style key for a reference, used to match objects found by different routes. */
export const refKey = (r: PDFRef) => `${r.objectNumber} ${r.generationNumber}`;
