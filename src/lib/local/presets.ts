/**
 * Saved tool settings ("presets"): which option fields can be saved, reading their values, applying
 * saved values back, and the saved list itself. Written against a small field shape that real
 * inputs, selects and textareas already have, so it is unit-tested without a DOM.
 * Passwords, files and hidden fields are never saved.
 */
import { presetKey } from './merge';
import {
  assertRecordSize,
  CAPS,
  LocalLimitError,
  type PresetRecord,
  type PresetValue,
  SCHEMA,
} from './records';
import { NAME_MAX } from './validate';

export interface FieldLike {
  name: string;
  /** input type, "select-one", "select-multiple" or "textarea". */
  type: string;
  value: string;
  checked?: boolean;
  options?: ArrayLike<{ value: string; selected: boolean }>;
}

const NEVER = new Set(['password', 'file', 'hidden', 'submit', 'button', 'reset', 'image']);

/** Named fields whose values may be saved. */
export function savableFields<F extends FieldLike>(fields: Iterable<F>): F[] {
  return [...fields].filter((f) => f.name !== '' && !NEVER.has(f.type));
}

/** Current values of the savable fields, by name. */
export function readFields(fields: Iterable<FieldLike>): Record<string, PresetValue> {
  const list = savableFields(fields);
  const data: Record<string, PresetValue> = {};
  const boxes = new Map<string, FieldLike[]>();
  for (const f of list) {
    if (f.type === 'checkbox') boxes.set(f.name, [...(boxes.get(f.name) ?? []), f]);
  }
  for (const f of list) {
    if (f.type === 'radio') {
      if (f.checked) data[f.name] = f.value;
    } else if (f.type === 'checkbox') {
      const group = boxes.get(f.name)!;
      data[f.name] =
        group.length === 1 ? !!f.checked : group.filter((b) => b.checked).map((b) => b.value);
    } else if (f.type === 'select-multiple') {
      data[f.name] = Array.from(f.options ?? [])
        .filter((o) => o.selected)
        .map((o) => o.value);
    } else {
      data[f.name] = f.value;
    }
  }
  return data;
}

/**
 * Puts saved values into the fields. Names that aren't on the form and values a select doesn't
 * offer are ignored. Returns the fields whose value changed, so the caller can fire input and
 * change events on them (dependent fields then show or hide).
 */
export function applyFields<F extends FieldLike>(
  fields: Iterable<F>,
  data: Record<string, PresetValue>,
): F[] {
  const changed: F[] = [];
  const list = savableFields(fields);
  // A radio group only changes when the saved value is one of its choices.
  const radioValues = new Map<string, Set<string>>();
  for (const f of list) {
    if (f.type === 'radio')
      radioValues.set(f.name, (radioValues.get(f.name) ?? new Set()).add(f.value));
  }
  for (const f of list) {
    if (!Object.hasOwn(data, f.name)) continue;
    const v = data[f.name]!;
    if (f.type === 'radio') {
      if (typeof v !== 'string' || !radioValues.get(f.name)?.has(v)) continue;
      const on = f.value === v;
      if (!!f.checked !== on) {
        f.checked = on;
        changed.push(f);
      }
    } else if (f.type === 'checkbox') {
      const on = typeof v === 'boolean' ? v : Array.isArray(v) ? v.includes(f.value) : v === 'on';
      if (!!f.checked !== on) {
        f.checked = on;
        changed.push(f);
      }
    } else if (f.type === 'select-one' || f.type === 'select-multiple') {
      const opts = Array.from(f.options ?? []);
      const want = Array.isArray(v) ? v : typeof v === 'string' ? [v] : [];
      if (f.type === 'select-one') {
        if (want.length !== 1 || !opts.some((o) => o.value === want[0]) || f.value === want[0])
          continue;
        f.value = want[0]!;
        changed.push(f);
      } else {
        let any = false;
        for (const o of opts) {
          const sel = want.includes(o.value);
          if (o.selected !== sel) {
            o.selected = sel;
            any = true;
          }
        }
        if (any) changed.push(f);
      }
    } else if (typeof v === 'string' && f.value !== v) {
      f.value = v;
      changed.push(f);
    }
  }
  return changed;
}

/** The preset applied when a tool opens. */
export const DEFAULT_PRESET = 'Default';

export function cleanPresetName(raw: string): string {
  const n = raw.replace(/\s+/g, ' ').trim();
  if (n === '') throw new LocalLimitError('Type a name for these settings first.');
  if (n.length > NAME_MAX.preset)
    throw new LocalLimitError(`Use a name of ${NAME_MAX.preset} characters or fewer.`);
  return n;
}

/** Presets for one tool, Default first, then by name. */
export function presetsFor(list: readonly PresetRecord[], tool: string): PresetRecord[] {
  return list
    .filter((p) => p.tool === tool)
    .sort((a, b) =>
      a.name === DEFAULT_PRESET ? -1 : b.name === DEFAULT_PRESET ? 1 : a.name.localeCompare(b.name),
    );
}

export function findPreset(
  list: readonly PresetRecord[],
  tool: string,
  name: string,
): PresetRecord | undefined {
  const k = presetKey({ tool, name });
  return list.find((p) => presetKey(p) === k);
}

/** Adds a preset, or replaces the one with the same tool and name. Throws LocalLimitError at the caps. */
export function upsertPreset(
  list: readonly PresetRecord[],
  tool: string,
  rawName: string,
  data: Record<string, PresetValue>,
  now = new Date(),
): PresetRecord[] {
  const name = cleanPresetName(rawName);
  const rec: PresetRecord = { schema: SCHEMA, tool, name, data, updated_at: now.toISOString() };
  assertRecordSize(rec, 'set of settings');
  const k = presetKey(rec);
  const i = list.findIndex((p) => presetKey(p) === k);
  if (i >= 0) return list.map((p, j) => (j === i ? rec : p));
  if (list.length >= CAPS.presets)
    throw new LocalLimitError(
      `This device already keeps ${CAPS.presets} saved settings, the most it can. Delete some on the Saved on this device page first.`,
    );
  return [...list, rec];
}

export function removePreset(
  list: readonly PresetRecord[],
  tool: string,
  name: string,
): PresetRecord[] {
  const k = presetKey({ tool, name });
  return list.filter((p) => presetKey(p) !== k);
}
