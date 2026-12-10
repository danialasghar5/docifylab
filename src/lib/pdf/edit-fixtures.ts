/**
 * Fixtures for the edit check's tests, built in memory: a one-page statement, the same statement
 * edited in an incremental update the way a PDF editor saves, signed files, and files with
 * duplicate font subsets or disagreeing metadata. Not imported by production code.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRef, PDFString, StandardFonts } from 'pdf-lib';
import { appendUpdate, type UpdateObject } from './test-fixtures.ts';

const CREATED = new Date('2025-03-03T09:00:00Z');

export const STATEMENT_LINES = {
  title: 'Account statement',
  opening: 'Opening balance 1,240.00',
  closing: 'Closing balance ',
  amount: '1,480.50',
  newAmount: '8,480.50',
};

/** A one-page statement saved once, as a statement system would produce it. */
export async function statementPdf(opts: { objectStreams?: boolean } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.setProducer('Statement Writer 4.2');
  doc.setCreator('Statement Writer 4.2');
  doc.setCreationDate(CREATED);
  doc.setModificationDate(CREATED);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([300, 200]);
  page.drawText(STATEMENT_LINES.title, { x: 20, y: 160, font, size: 14 });
  page.drawText(STATEMENT_LINES.opening, { x: 20, y: 130, font, size: 12 });
  page.drawText(STATEMENT_LINES.closing + STATEMENT_LINES.amount, {
    x: 20,
    y: 110,
    font,
    size: 12,
  });
  return doc.save({ useObjectStreams: opts.objectStreams ?? false });
}

/** Where the closing amount sits on the statement page (PDF user space). */
async function amountBox(): Promise<{ x: number; width: number }> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  return {
    x: 20 + font.widthOfTextAtSize(STATEMENT_LINES.closing, 12),
    width: font.widthOfTextAtSize(STATEMENT_LINES.amount, 12),
  };
}

async function pageInfo(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const page = doc.getPages()[0];
  if (!page) throw new Error('no page');
  const size = doc.context.largestObjectNumber + 1;
  const info = doc.context.trailerInfo.Info;
  return { doc, page, size, infoNum: info instanceof PDFRef ? info.objectNumber : null };
}

/**
 * The worked example: the statement, then one incremental update (as an editor would save it)
 * that appends a content stream drawing a white box over the closing amount and a new amount on
 * top, adds a font for it, rewrites the document properties and writes a new file ID.
 */
export async function editedStatementPdf(): Promise<Uint8Array> {
  const base = await statementPdf();
  const { page, size, infoNum } = await pageInfo(base);
  const { x, width } = await amountBox();
  const contentNum = size;
  const fontNum = size + 1;
  const stream = [
    'q 1 1 1 rg',
    `${(x - 1).toFixed(2)} 106 ${(width + 2).toFixed(2)} 15 re f Q`,
    `BT /FEd 12 Tf ${x.toFixed(2)} 110 Td (${STATEMENT_LINES.newAmount}) Tj ET`,
  ].join('\n');
  const node = page.node;
  const old = node.get(PDFName.of('Contents'));
  const contents = PDFArray.withContext(node.context);
  if (old instanceof PDFArray) for (const r of old.asArray()) contents.push(r);
  else if (old) contents.push(old);
  contents.push(PDFRef.of(contentNum));
  node.set(PDFName.of('Contents'), contents);
  const res = node.context.lookup(node.get(PDFName.of('Resources')));
  if (!(res instanceof PDFDict)) throw new Error('no resources');
  const fonts = res.lookup(PDFName.of('Font'), PDFDict);
  fonts.set(PDFName.of('FEd'), PDFRef.of(fontNum));
  node.set(PDFName.of('Resources'), res);
  const objects: UpdateObject[] = [
    { num: page.ref.objectNumber, body: node.toString() },
    { num: contentNum, body: '<< >>', stream },
    {
      num: fontNum,
      body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    },
  ];
  if (infoNum !== null) {
    objects.push({
      num: infoNum,
      body: '<< /Producer (Example PDF Editor 9.1) /Creator (Statement Writer 4.2) /CreationDate (D:20250303090000Z) /ModDate (D:20250305143000Z) >>',
    });
  }
  return appendUpdate(base, objects, {
    trailer: '/ID [<8F1C2A0B9D3E4F5061728394A5B6C7D8> <1A2B3C4D5E6F708192A3B4C5D6E7F809>]',
  });
}

/** Cover and retype done in a single save (as a template or a re-export would leave it). */
export async function coveredInOneSavePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([300, 200]);
  const { x, width } = await amountBox();
  page.drawText(STATEMENT_LINES.closing + STATEMENT_LINES.amount, {
    x: 20,
    y: 110,
    font,
    size: 12,
  });
  const { rgb } = await import('pdf-lib');
  page.drawRectangle({ x: x - 1, y: 106, width: width + 2, height: 15, color: rgb(1, 1, 1) });
  page.drawText(STATEMENT_LINES.newAmount, { x, y: 110, font, size: 12 });
  return doc.save({ useObjectStreams: false });
}

/** A FreeText annotation placed over the closing amount. */
export async function freeTextOverTextPdf(): Promise<Uint8Array> {
  const base = await statementPdf();
  const { page, size } = await pageInfo(base);
  const { x, width } = await amountBox();
  const annotNum = size;
  const annots = PDFArray.withContext(page.node.context);
  annots.push(PDFRef.of(annotNum));
  page.node.set(PDFName.of('Annots'), annots);
  return appendUpdate(base, [
    { num: page.ref.objectNumber, body: page.node.toString() },
    {
      num: annotNum,
      body: `<< /Type /Annot /Subtype /FreeText /Rect [${x - 1} 106 ${x + width + 1} 122] /Contents (${STATEMENT_LINES.newAmount}) /DA (/Helv 12 Tf 0 g) >>`,
    },
  ]);
}

const latin1 = (b: Uint8Array) => new TextDecoder('latin1').decode(b);
const bytesOf = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);

/**
 * Adds a signature dictionary in its own incremental update and fills in /ByteRange so the
 * signature covers the file up to the end of that update, like a signing tool does. The /Contents
 * is zeros: this only exercises the byte-range logic, not the cryptography.
 */
export async function signPdf(base: Uint8Array, name = 'A. Signer'): Promise<Uint8Array> {
  const { size } = await pageInfo(base);
  const placeholder = '/ByteRange [0 0 0 0]                                    ';
  const zeros = '0'.repeat(64);
  const signed = await appendUpdate(base, [
    {
      num: size,
      body: `<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached ${placeholder} /Contents <${zeros}> /M (D:20250306100000Z) /Name (${name}) >>`,
    },
  ]);
  const text = latin1(signed);
  const at = text.lastIndexOf(placeholder);
  const cStart = text.indexOf('/Contents <', at) + '/Contents '.length;
  const cEnd = text.indexOf('>', cStart) + 1;
  const br = `/ByteRange [0 ${cStart} ${cEnd} ${signed.length - cEnd}]`.padEnd(
    placeholder.length,
    ' ',
  );
  return bytesOf(text.slice(0, at) + br + text.slice(at + placeholder.length));
}

/** Statement → signed → a later save that appends page content. */
export async function signedThenContentChangedPdf(): Promise<Uint8Array> {
  const signed = await signPdf(await statementPdf());
  const { page, size } = await pageInfo(signed);
  const contents = PDFArray.withContext(page.node.context);
  const old = page.node.get(PDFName.of('Contents'));
  if (old instanceof PDFArray) for (const r of old.asArray()) contents.push(r);
  else if (old) contents.push(old);
  contents.push(PDFRef.of(size));
  page.node.set(PDFName.of('Contents'), contents);
  return appendUpdate(signed, [
    { num: page.ref.objectNumber, body: page.node.toString() },
    { num: size, body: '<< >>', stream: 'q 1 1 1 rg 100 100 50 20 re f Q' },
  ]);
}

/** Statement → signed → a later save that only adds a comment annotation. */
export async function signedThenCommentedPdf(): Promise<Uint8Array> {
  const signed = await signPdf(await statementPdf());
  const { page, size } = await pageInfo(signed);
  const annots = PDFArray.withContext(page.node.context);
  annots.push(PDFRef.of(size));
  page.node.set(PDFName.of('Annots'), annots);
  return appendUpdate(signed, [
    { num: page.ref.objectNumber, body: page.node.toString() },
    {
      num: size,
      body: '<< /Type /Annot /Subtype /Text /Rect [250 170 270 190] /Contents (Received) >>',
    },
  ]);
}

/** LiberationSans from pdf.js's standard fonts, for fixtures that embed a TrueType font. */
export function liberationSans(): Uint8Array {
  const require = createRequire(import.meta.url);
  const dir = require.resolve('pdfjs-dist/package.json').replace(/package\.json$/, '');
  return new Uint8Array(readFileSync(`${dir}standard_fonts/LiberationSans-Regular.ttf`));
}

/**
 * One page drawing text in two embedded subsets of the same font (ABCDEF+LiberationSans and
 * GHIJKL+LiberationSans) and a non-embedded Helvetica; with `splitPages`, each subset on its
 * own page instead.
 */
export async function duplicateSubsetPdf(opts: { splitPages?: boolean } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const ctx = doc.context;
  const ttf = liberationSans();
  const widths = ctx.obj(Array.from({ length: 95 }, () => 556));
  const makeFont = (prefix: string) => {
    const file = ctx.register(ctx.flateStream(ttf, { Length1: ttf.length }));
    const descriptor = ctx.register(
      ctx.obj({
        Type: 'FontDescriptor',
        FontName: `${prefix}+LiberationSans`,
        Flags: 32,
        FontBBox: [-203, -303, 1050, 910],
        ItalicAngle: 0,
        Ascent: 905,
        Descent: -212,
        CapHeight: 716,
        StemV: 80,
        FontFile2: file,
      }),
    );
    return ctx.register(
      ctx.obj({
        Type: 'Font',
        Subtype: 'TrueType',
        BaseFont: `${prefix}+LiberationSans`,
        FirstChar: 32,
        LastChar: 126,
        Widths: widths,
        Encoding: 'WinAnsiEncoding',
        FontDescriptor: descriptor,
      }),
    );
  };
  const a = makeFont('ABCDEF');
  const b = makeFont('GHIJKL');
  // The same family, not embedded (no FontFile): how an editor adds text without the font.
  const helv = ctx.register(
    ctx.obj({
      Type: 'Font',
      Subtype: 'TrueType',
      BaseFont: 'LiberationSans',
      FirstChar: 32,
      LastChar: 126,
      Widths: widths,
      Encoding: 'WinAnsiEncoding',
    }),
  );
  const addPage = (fonts: Record<string, PDFRef>, ops: string) => {
    const page = doc.addPage([300, 200]);
    const res = ctx.obj({ Font: ctx.obj(fonts) });
    page.node.set(PDFName.of('Resources'), res);
    page.node.set(PDFName.of('Contents'), ctx.register(ctx.stream(ops)));
  };
  if (opts.splitPages) {
    addPage({ FA: a }, 'BT /FA 12 Tf 20 150 Td (Total due) Tj ET');
    addPage({ FB: b }, 'BT /FB 12 Tf 20 150 Td (Amount paid) Tj ET');
  } else {
    addPage(
      { FA: a, FB: b, FH: helv },
      'BT /FA 12 Tf 20 150 Td (Total due) Tj ET BT /FB 12 Tf 20 130 Td (9,999.00) Tj ET BT /FH 12 Tf 20 110 Td (Paid) Tj ET',
    );
  }
  return doc.save({ useObjectStreams: false });
}

/** Info dictionary and XMP metadata that disagree, with an XMP history. */
export async function metadataMismatchPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.setProducer('Statement Writer 4.2');
  doc.setCreator('Statement Writer 4.2');
  doc.setCreationDate(CREATED);
  doc.setModificationDate(CREATED);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([300, 200]).drawText('Hello', { x: 20, y: 150, font, size: 12 });
  const xmp = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:pdf="http://ns.adobe.com/pdf/1.3/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/" xmlns:stEvt="http://ns.adobe.com/xap/1.0/sType/ResourceEvent#"
 pdf:Producer="Example PDF Editor 9.1" xmp:CreatorTool="Statement Writer 4.2" xmp:CreateDate="2025-03-03T09:00:00Z" xmp:ModifyDate="2025-03-05T14:30:00Z">
<xmpMM:History><rdf:Seq>
<rdf:li stEvt:action="created" stEvt:softwareAgent="Statement Writer 4.2" stEvt:when="2025-03-03T09:00:00Z"/>
<rdf:li rdf:parseType="Resource"><stEvt:action>saved</stEvt:action><stEvt:softwareAgent>Example PDF Editor 9.1</stEvt:softwareAgent><stEvt:when>2025-03-05T14:30:00Z</stEvt:when></rdf:li>
</rdf:Seq></xmpMM:History>
</rdf:Description></rdf:RDF></x:xmpmeta>
<?xpacket end="w"?>`;
  const stream = doc.context.stream(xmp, { Type: 'Metadata', Subtype: 'XML' });
  doc.catalog.set(PDFName.of('Metadata'), doc.context.register(stream));
  doc.catalog.set(PDFName.of('Lang'), PDFString.of('en'));
  return doc.save({ useObjectStreams: false });
}
