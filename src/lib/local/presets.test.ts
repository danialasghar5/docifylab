import { describe, expect, it } from 'vitest';
import {
  applyFields,
  DEFAULT_PRESET,
  type FieldLike,
  findPreset,
  presetsFor,
  readFields,
  removePreset,
  savableFields,
  upsertPreset,
} from './presets';
import { CAPS, LocalLimitError, type PresetRecord } from './records';
import { loadPresets, PRESETS_KEY, storePresets } from './storage';

/** Plain objects shaped like the fields of the compress-pdf and redact-image option forms. */
function form(): FieldLike[] {
  return [
    { name: 'level', type: 'radio', value: 'recommended', checked: true },
    { name: 'level', type: 'radio', value: 'strong', checked: false },
    { name: 'target', type: 'radio', value: 'none', checked: true },
    { name: 'target', type: 'radio', value: 'custom', checked: false },
    { name: 'customMb', type: 'number', value: '' },
    { name: 'rasterize', type: 'checkbox', value: 'on', checked: false },
    {
      name: 'fill',
      type: 'select-one',
      value: '#000000',
      options: [
        { value: '#000000', selected: true },
        { value: 'custom', selected: false },
      ],
    },
    { name: 'customFill', type: 'color', value: '#333333' },
    { name: 'note', type: 'textarea', value: 'hello' },
    { name: 'password', type: 'password', value: 'hunter2' },
    { name: 'upload', type: 'file', value: 'C:\\fakepath\\a.pdf' },
    { name: 'token', type: 'hidden', value: 'abc' },
    { name: '', type: 'text', value: 'unnamed' },
  ];
}

describe('saving a form', () => {
  it('never includes passwords, files, hidden or unnamed fields', () => {
    const names = savableFields(form()).map((f) => f.name);
    expect(names).not.toContain('password');
    expect(names).not.toContain('upload');
    expect(names).not.toContain('token');
    expect(names).not.toContain('');
    const data = readFields(form());
    expect(data).toEqual({
      level: 'recommended',
      target: 'none',
      customMb: '',
      rasterize: false,
      fill: '#000000',
      customFill: '#333333',
      note: 'hello',
    });
    expect(JSON.stringify(data)).not.toContain('hunter2');
  });

  it('reads several checkboxes with one name as a list', () => {
    const fields: FieldLike[] = [
      { name: 'cols', type: 'checkbox', value: 'a', checked: true },
      { name: 'cols', type: 'checkbox', value: 'b', checked: false },
      { name: 'cols', type: 'checkbox', value: 'c', checked: true },
    ];
    expect(readFields(fields)).toEqual({ cols: ['a', 'c'] });
  });
});

describe('applying saved values', () => {
  it('round-trips and reports what changed', () => {
    const source = form();
    source[0]!.checked = false;
    source[1]!.checked = true;
    source[2]!.checked = false;
    source[3]!.checked = true;
    source[4]!.value = '0.5';
    source[5]!.checked = true;
    source[6]!.value = 'custom';
    source[7]!.value = '#ff0000';
    const data = readFields(source);

    const target = form();
    const changed = applyFields(target, data);
    expect(readFields(target)).toEqual(data);
    expect(changed.map((f) => `${f.name}=${f.value}`)).toEqual([
      'level=recommended',
      'level=strong',
      'target=none',
      'target=custom',
      'customMb=0.5',
      'rasterize=on',
      'fill=custom',
      'customFill=#ff0000',
    ]);
    // Applying again changes nothing, so no events fire.
    expect(applyFields(target, data)).toEqual([]);
  });

  it('never fills a password, and ignores unknown names and values', () => {
    const target = form();
    const changed = applyFields(target, {
      password: 'stolen',
      upload: 'x',
      level: 'ultra',
      fill: '#123456',
      nothere: 'x',
    } as Record<string, string>);
    expect(changed).toEqual([]);
    expect(target.find((f) => f.name === 'password')!.value).toBe('hunter2');
    expect(target.filter((f) => f.name === 'level').map((f) => f.checked)).toEqual([true, false]);
  });
});

describe('the saved list', () => {
  const now = new Date('2026-12-07T10:00:00Z');

  it('adds, replaces by name, sorts Default first and removes', () => {
    let list: PresetRecord[] = [];
    list = upsertPreset(list, 'compress-pdf', '  Small   files ', { level: 'strong' }, now);
    list = upsertPreset(list, 'compress-pdf', DEFAULT_PRESET, { level: 'lossless' }, now);
    list = upsertPreset(list, 'split-pdf', DEFAULT_PRESET, { mode: 'every' }, now);
    expect(list[0]).toEqual({
      schema: 1,
      tool: 'compress-pdf',
      name: 'Small files',
      data: { level: 'strong' },
      updated_at: '2026-12-07T10:00:00.000Z',
    });
    list = upsertPreset(list, 'compress-pdf', 'small files', { level: 'recommended' }, now);
    expect(list).toHaveLength(3);
    expect(presetsFor(list, 'compress-pdf').map((p) => p.name)).toEqual(['Default', 'small files']);
    expect(findPreset(list, 'compress-pdf', 'SMALL FILES')!.data).toEqual({ level: 'recommended' });
    list = removePreset(list, 'compress-pdf', 'Small files');
    expect(list.map((p) => `${p.tool}/${p.name}`)).toEqual([
      'compress-pdf/Default',
      'split-pdf/Default',
    ]);
  });

  it('enforces the name, the cap and the size limit with plain messages', () => {
    expect(() => upsertPreset([], 'compress-pdf', '   ', {})).toThrow(
      'Type a name for these settings first.',
    );
    expect(() => upsertPreset([], 'compress-pdf', 'x'.repeat(61), {})).toThrow(LocalLimitError);
    const full = Array.from(
      { length: CAPS.presets },
      (_, i) => upsertPreset([], 't', `P${i}`, {}, now)[0]!,
    );
    expect(() => upsertPreset(full, 't', 'One more', {})).toThrow(
      /already keeps 100 saved settings/,
    );
    // Replacing one that exists is still allowed at the cap.
    expect(upsertPreset(full, 't', 'P3', { a: 'b' })).toHaveLength(CAPS.presets);
    const huge = Object.fromEntries(
      Array.from({ length: 40 }, (_, i) => [`f${i}`, 'x'.repeat(1900)]),
    );
    expect(() => upsertPreset([], 't', 'Huge', huge)).toThrow(/larger than 64 KB/);
  });
});

describe('localStorage adapter', () => {
  function memory() {
    const m = new Map<string, string>();
    return {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
      m,
    };
  }

  it('stores under docifylab:presets and skips damaged entries on read', () => {
    const s = memory();
    const list = upsertPreset([], 'compress-pdf', 'Default', { level: 'strong' });
    storePresets(list, s);
    expect(JSON.parse(s.m.get(PRESETS_KEY)!)).toEqual(list);
    s.m.set(PRESETS_KEY, JSON.stringify([...list, { schema: 9 }, 'junk']));
    expect(loadPresets(s)).toEqual(list);
    s.m.set(PRESETS_KEY, '{broken');
    expect(loadPresets(s)).toEqual([]);
    storePresets([], s);
    expect(s.m.has(PRESETS_KEY)).toBe(false);
  });
});
