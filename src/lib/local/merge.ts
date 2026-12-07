/**
 * Merge rules for importing a backup into what is already on the device, and the caps.
 * Presets match on tool + name and collections on id: the newer updated_at wins. Receipts never
 * change once made, so a receipt with an id already here is skipped. Pure.
 */
import { CAPS, type CollectionRecord, type PresetRecord, type ReceiptRecord } from './records';

export interface MergeOutcome<T> {
  list: T[];
  added: number;
  updated: number;
  /** Already here and not older (or an identical receipt). */
  skipped: number;
  /** Left out because the cap was reached. */
  overCap: number;
}

function mergeBy<T>(
  existing: readonly T[],
  incoming: readonly T[],
  key: (r: T) => string,
  cap: number,
  replaces: (incoming: T, current: T) => boolean,
): MergeOutcome<T> {
  const list = [...existing];
  const at = new Map(list.map((r, i) => [key(r), i]));
  const out: MergeOutcome<T> = { list, added: 0, updated: 0, skipped: 0, overCap: 0 };
  for (const r of incoming) {
    const k = key(r);
    const i = at.get(k);
    if (i !== undefined) {
      if (replaces(r, list[i]!)) {
        list[i] = r;
        out.updated++;
      } else out.skipped++;
    } else if (list.length >= cap) {
      out.overCap++;
    } else {
      at.set(k, list.length);
      list.push(r);
      out.added++;
    }
  }
  return out;
}

const newer = <T extends { updated_at: string }>(a: T, b: T) =>
  Date.parse(a.updated_at) > Date.parse(b.updated_at);

export const presetKey = (p: Pick<PresetRecord, 'tool' | 'name'>) =>
  `${p.tool}\u0000${p.name.toLowerCase()}`;

export function mergePresets(existing: readonly PresetRecord[], incoming: readonly PresetRecord[]) {
  return mergeBy(existing, incoming, presetKey, CAPS.presets, newer);
}

export function mergeReceipts(
  existing: readonly ReceiptRecord[],
  incoming: readonly ReceiptRecord[],
) {
  return mergeBy(
    existing,
    incoming,
    (r) => r.id,
    CAPS.receipts,
    () => false,
  );
}

export function mergeCollections(
  existing: readonly CollectionRecord[],
  incoming: readonly CollectionRecord[],
) {
  return mergeBy(existing, incoming, (c) => c.id, CAPS.collections, newer);
}

/** "Added 3, updated 1, skipped 2 already here. 4 left out: the limit of 100 was reached." */
export function outcomeLine(label: string, o: MergeOutcome<unknown>, cap: number): string {
  const parts = [`${o.added} added`];
  if (o.updated) parts.push(`${o.updated} updated`);
  if (o.skipped) parts.push(`${o.skipped} already here`);
  let line = `${label}: ${parts.join(', ')}.`;
  if (o.overCap)
    line += ` ${o.overCap} left out: this device keeps at most ${cap.toLocaleString('en')}.`;
  return line;
}
