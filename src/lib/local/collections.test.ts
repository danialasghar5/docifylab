import { describe, expect, it } from 'vitest';
import {
  addToCollection,
  collectionBibtex,
  collectionFileName,
  entryKey,
  mergeCsl,
  newCollection,
  normaliseDoi,
  parseReferenceFile,
  renameCollection,
  toCslRecords,
} from './collections';
import { CAPS, type CslRecordItem } from './records';
import { checkCollection } from './validate';

const sleep: CslRecordItem = {
  id: 'ref1',
  type: 'article-journal',
  title: 'Sleep and memory',
  author: [{ family: 'Diekelmann', given: 'Susanne' }],
  issued: { 'date-parts': [[2010]] },
  DOI: '10.1038/nrn2762',
  'container-title': 'Nature Reviews Neuroscience',
};
const noDoi: CslRecordItem = {
  id: 'ref2',
  type: 'book',
  title: 'The Élements of Style',
  author: [{ family: 'Strunk', given: 'William' }],
  issued: { 'date-parts': [[1959]] },
  publisher: 'Macmillan',
};

describe('matching entries', () => {
  it('uses the DOI, else the normalised title and year', () => {
    expect(normaliseDoi('https://doi.org/10.1038/NRN2762.')).toBe('10.1038/nrn2762');
    expect(normaliseDoi('10.1000%2Fabc')).toBe('10.1000/abc');
    expect(normaliseDoi('%E0%A4%A')).toBeNull();
    expect(entryKey(sleep)).toBe('doi:10.1038/nrn2762');
    expect(entryKey(noDoi)).toBe('title:the elements of style|1959');
    expect(entryKey({ id: 'x', type: 'book' })).toBeNull();
  });
});

describe('merging into a collection', () => {
  it('skips the same DOI and the same title and year, and keeps ids unique', () => {
    const again = {
      ...sleep,
      id: 'ref9',
      DOI: 'https://doi.org/10.1038/NRN2762',
      title: 'Different wording',
    };
    const sameTitle = { ...noDoi, id: 'ref1', title: 'the elements of style!' };
    const otherYear = { ...noDoi, id: 'ref1', issued: { 'date-parts': [[1979]] } };
    const m = mergeCsl([sleep, noDoi], [again, sameTitle, otherYear]);
    expect(m.added).toBe(1);
    expect(m.duplicates).toBe(2);
    expect(m.items.map((i) => i.id)).toEqual(['ref1', 'ref2', 'item3']);
  });

  it('makes, adds to and renames collections', () => {
    const now = new Date('2026-12-07T10:00:00Z');
    const c = newCollection('  Thesis   chapter 2 ', [sleep, { ...sleep, id: 'dup' }], 0, now);
    expect(c.name).toBe('Thesis chapter 2');
    expect(c.csl_json).toHaveLength(1);
    expect(checkCollection(c).ok).toBe(true);
    const later = new Date('2026-12-08T10:00:00Z');
    const r = addToCollection(c, [sleep, noDoi], later);
    expect(r).toMatchObject({ added: 1, duplicates: 1 });
    expect(r.collection.updated_at).toBe('2026-12-08T10:00:00.000Z');
    expect(
      addToCollection(r.collection, [sleep], new Date('2027-01-01')).collection.updated_at,
    ).toBe('2026-12-08T10:00:00.000Z');
    expect(renameCollection(c, 'Final', later).name).toBe('Final');
    expect(() => renameCollection(c, '  ')).toThrow('Type a name for the collection first.');
    expect(() => newCollection('One too many', [sleep], CAPS.collections)).toThrow(
      /already keeps 50 collections/,
    );
    expect(collectionFileName({ name: 'A/B: notes' }, 'bib')).toBe('A-B- notes.bib');
  });

  it('refuses a collection over 64 KB', () => {
    const c = newCollection('Big', [], 0);
    const many = Array.from({ length: 400 }, (_, i) => ({
      id: `r${i}`,
      type: 'book',
      title: `Book number ${i} ${'x'.repeat(180)}`,
    }));
    expect(() => addToCollection(c, many)).toThrow(/larger than 64 KB/);
  });

  it('copies items as plain CSL-JSON, fixing missing ids', () => {
    const items = toCslRecords([
      { ...sleep, _graph: [1] },
      { type: 'book', title: 'No id' },
      'junk',
      null,
    ]);
    expect(items).toEqual([{ ...sleep }, { id: 'item2', type: 'book', title: 'No id' }]);
  });
});

describe('reference files', () => {
  it('round-trips a small collection through BibTeX', async () => {
    const c = newCollection('Round trip', [sleep, noDoi], 0);
    const bib = await collectionBibtex(c);
    expect(bib).toContain('@article{');
    expect(bib).toContain('doi = {10.1038/nrn2762}');
    expect(bib).toContain('@book{');
    const back = await parseReferenceFile(bib, 'round-trip.bib');
    expect(back).toHaveLength(2);
    expect(back[0]).toMatchObject({
      type: 'article-journal',
      title: 'Sleep and memory',
      DOI: '10.1038/nrn2762',
      issued: { 'date-parts': [[2010]] },
    });
    expect(back[0]!.author).toEqual([{ given: 'Susanne', family: 'Diekelmann' }]);
    expect(back[1]).toMatchObject({
      type: 'book',
      title: 'The Élements of Style',
      publisher: 'Macmillan',
    });
    expect(Object.keys(back[0]!).some((k) => k.startsWith('_'))).toBe(false);
    // The same entries merged back in are all duplicates.
    expect(mergeCsl(c.csl_json, back)).toMatchObject({ added: 0, duplicates: 2 });
  });

  it('reads CSL-JSON, and says plainly when a file is unusable', async () => {
    expect(await parseReferenceFile(JSON.stringify([sleep]), 'refs.json')).toEqual([sleep]);
    expect(await parseReferenceFile(JSON.stringify(sleep))).toEqual([sleep]);
    await expect(parseReferenceFile('', 'a.bib')).rejects.toThrow('This file is empty.');
    await expect(parseReferenceFile('[{"nope":1}]', 'a.json')).rejects.toThrow(
      /No CSL-JSON references/,
    );
    await expect(parseReferenceFile('just some words', 'a.txt')).rejects.toThrow(
      /doesn’t look like/,
    );
    await expect(parseReferenceFile('@comment{nothing here}', 'a.bib')).rejects.toThrow(
      /No BibTeX entries|couldn’t be read/,
    );
  });
});
