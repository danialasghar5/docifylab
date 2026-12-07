import { describe, expect, it } from 'vitest';
import { mergeCollections, mergePresets, mergeReceipts, outcomeLine } from './merge';
import {
  CAPS,
  type CollectionRecord,
  MAX_RECORD_BYTES,
  type PresetRecord,
  type ReceiptRecord,
  recordBytes,
} from './records';
import { checkCollection, checkPreset, checkReceipt, makeBundle, parseBundle } from './validate';

const preset = (over: Partial<PresetRecord> = {}): PresetRecord => ({
  schema: 1,
  tool: 'compress-pdf',
  name: 'Default',
  data: { level: 'strong', rasterize: true },
  updated_at: '2026-12-01T10:00:00.000Z',
  ...over,
});

let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

const receipt = (over: Partial<ReceiptRecord> = {}): ReceiptRecord => ({
  schema: 1,
  id: uuid(),
  tool: 'check-pdf-redaction',
  tool_version: 'abc1234',
  created_at: '2026-12-07T09:30:00.000Z',
  file_sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  file_size: 3,
  file_name: null,
  result: { pages_checked: 3, boxes_and_marks: 14 },
  ...over,
});

const collection = (over: Partial<CollectionRecord> = {}): CollectionRecord => ({
  schema: 1,
  id: uuid(),
  name: 'Thesis',
  csl_json: [
    { id: 'ref1', type: 'article-journal', title: 'Sleep and memory', DOI: '10.1038/nrn2762' },
  ],
  updated_at: '2026-12-02T10:00:00.000Z',
  ...over,
});

describe('record checks', () => {
  it('accepts good records and drops unknown fields', () => {
    const p = checkPreset({ ...preset(), extra: 'x' });
    expect(p.ok).toBe(true);
    if (p.ok) expect(p.value).not.toHaveProperty('extra');
    expect(checkReceipt(receipt()).ok).toBe(true);
    expect(checkCollection(collection()).ok).toBe(true);
  });

  it('rejects unknown schema versions', () => {
    expect(checkPreset({ ...preset(), schema: 2 })).toEqual({
      ok: false,
      error: 'preset: schema 2 is not supported',
    });
    expect(checkReceipt({ ...receipt(), schema: undefined }).ok).toBe(false);
    expect(checkCollection({ ...collection(), schema: '1' }).ok).toBe(false);
  });

  it('rejects wrong types', () => {
    expect(checkPreset({ ...preset(), data: [] }).ok).toBe(false);
    expect(checkPreset({ ...preset(), data: { a: 1 } }).ok).toBe(false);
    expect(checkPreset({ ...preset(), data: { a: { nested: true } } }).ok).toBe(false);
    expect(checkPreset({ ...preset(), tool: '../etc' }).ok).toBe(false);
    expect(checkPreset({ ...preset(), name: '' }).ok).toBe(false);
    expect(checkPreset({ ...preset(), updated_at: 'yesterday' }).ok).toBe(false);
    expect(checkReceipt({ ...receipt(), file_size: '3' }).ok).toBe(false);
    expect(checkReceipt({ ...receipt(), file_size: -1 }).ok).toBe(false);
    expect(checkReceipt({ ...receipt(), file_sha256: 'xyz' }).ok).toBe(false);
    expect(checkReceipt({ ...receipt(), id: 'not-a-uuid' }).ok).toBe(false);
    expect(checkReceipt({ ...receipt(), file_name: 42 }).ok).toBe(false);
    expect(checkReceipt({ ...receipt(), result: 'all fine' }).ok).toBe(false);
    expect(checkReceipt({ ...receipt(), result: { n: Number.NaN } }).ok).toBe(false);
    expect(checkCollection({ ...collection(), csl_json: {} }).ok).toBe(false);
    expect(checkCollection({ ...collection(), csl_json: [{ id: 'a' }] }).ok).toBe(false);
    expect(
      checkCollection({ ...collection(), csl_json: [{ id: 'a', type: 'book', title: 7 }] }).ok,
    ).toBe(false);
  });

  it('rejects records over 64 KB', () => {
    const big = preset({
      data: Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`f${i}`, 'x'.repeat(1900)])),
    });
    expect(recordBytes(big)).toBeGreaterThan(MAX_RECORD_BYTES);
    expect(checkPreset(big)).toEqual({ ok: false, error: 'a preset is larger than 64 KB' });
    const items = Array.from({ length: 400 }, (_, i) => ({
      id: `r${i}`,
      type: 'book',
      title: 'y'.repeat(200),
    }));
    expect(checkCollection(collection({ csl_json: items })).ok).toBe(false);
  });

  it('drops citation-js internals from CSL items', () => {
    const c = checkCollection(
      collection({ csl_json: [{ id: 'a', type: 'book', title: 'T', _graph: [{ type: 'x' }] }] }),
    );
    expect(c.ok && c.value.csl_json[0]).toEqual({ id: 'a', type: 'book', title: 'T' });
  });
});

describe('backup bundle', () => {
  it('round-trips a good bundle', () => {
    const b = makeBundle(
      { presets: [preset()], receipts: [receipt()], collections: [collection()] },
      new Date('2026-12-07T12:00:00Z'),
    );
    expect(b.schema).toBe(1);
    expect(b.exported_at).toBe('2026-12-07T12:00:00.000Z');
    const parsed = parseBundle(JSON.stringify(b));
    expect(parsed.presets).toEqual(b.presets);
    expect(parsed.receipts).toEqual(b.receipts);
    expect(parsed.collections).toEqual(b.collections);
    expect(parsed.rejected).toEqual([]);
  });

  it('refuses a wrong or newer schema, and files that are not backups', () => {
    expect(() => parseBundle(JSON.stringify({ schema: 2, presets: [] }))).toThrow(/newer version/);
    expect(() => parseBundle(JSON.stringify({ presets: [] }))).toThrow(/no schema version/);
    expect(() => parseBundle('{nope')).toThrow(/valid JSON/);
    expect(() => parseBundle('[1,2]')).toThrow(/isn’t a DocifyLab backup/);
    expect(() => parseBundle(JSON.stringify({ schema: 1, receipts: {} }))).toThrow(/isn’t a list/);
  });

  it('leaves out bad and oversize records and says why', () => {
    const big = preset({
      name: 'Big',
      data: {
        a: 'x'.repeat(2000),
        ...Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`f${i}`, 'x'.repeat(1900)])),
      },
    });
    const parsed = parseBundle(
      JSON.stringify({
        schema: 1,
        presets: [preset(), big, 'junk'],
        receipts: [receipt({ file_size: -5 })],
        collections: [],
      }),
    );
    expect(parsed.presets).toHaveLength(1);
    expect(parsed.receipts).toHaveLength(0);
    expect(parsed.rejected).toEqual([
      'a preset is larger than 64 KB',
      'a preset is not an object',
      'receipt: file_size is not a whole number of bytes',
    ]);
  });
});

describe('merge rules', () => {
  it('keeps the newer preset for the same tool and name', () => {
    const old = preset();
    const newer = preset({ data: { level: 'lossless' }, updated_at: '2026-12-05T10:00:00.000Z' });
    const other = preset({ name: 'Small files' });
    const o = mergePresets([old], [newer, other]);
    expect(o.list).toEqual([newer, other]);
    expect(o).toMatchObject({ added: 1, updated: 1, skipped: 0 });
    const back = mergePresets([newer], [old]);
    expect(back.list).toEqual([newer]);
    expect(back.skipped).toBe(1);
  });

  it('matches preset names without regard to case', () => {
    const o = mergePresets(
      [preset()],
      [preset({ name: 'default', updated_at: '2026-12-09T00:00:00.000Z' })],
    );
    expect(o.list).toHaveLength(1);
    expect(o.updated).toBe(1);
  });

  it('skips receipts already here by id', () => {
    const a = receipt();
    const o = mergeReceipts([a], [{ ...a, result: { changed: true } }, receipt()]);
    expect(o.list).toHaveLength(2);
    expect(o.list[0]).toBe(a);
    expect(o).toMatchObject({ added: 1, skipped: 1, updated: 0 });
  });

  it('keeps the newer collection with the same id', () => {
    const c = collection();
    const renamed = { ...c, name: 'Thesis, final', updated_at: '2026-12-06T00:00:00.000Z' };
    expect(mergeCollections([c], [renamed]).list).toEqual([renamed]);
    expect(mergeCollections([renamed], [c]).list).toEqual([renamed]);
  });

  it('stops at the caps and counts what was left out', () => {
    const many = Array.from({ length: CAPS.presets }, (_, i) => preset({ name: `P${i}` }));
    const o = mergePresets(many, [
      preset({ name: 'One more' }),
      preset({ name: 'P1', updated_at: '2027-01-01T00:00:00.000Z' }),
    ]);
    expect(o.list).toHaveLength(CAPS.presets);
    expect(o).toMatchObject({ overCap: 1, updated: 1 });
    expect(outcomeLine('Saved settings', o, CAPS.presets)).toBe(
      'Saved settings: 0 added, 1 updated. 1 left out: this device keeps at most 100.',
    );
    const cols = Array.from({ length: CAPS.collections }, () => collection());
    expect(mergeCollections(cols, [collection()]).overCap).toBe(1);
    const rs = Array.from({ length: CAPS.receipts }, () => receipt());
    expect(mergeReceipts(rs, [receipt()]).overCap).toBe(1);
  });
});
