import { type Zippable, zipSync } from 'fflate';

export interface ZipEntry {
  name: string;
  bytes: Uint8Array;
}

/** Already-compressed formats are stored, not deflated (saves time, no size gain to lose). */
const STORED = /\.(jpe?g|png|webp|gif|zip|gz|pdf)$/i;

/** Makes names unique and safe as ZIP paths: "a.pdf", "a (2).pdf", … */
function sanitise(raw: string): string {
  let out = '';
  for (const ch of raw) out += ch.charCodeAt(0) < 0x20 || '\\/:*?"<>|'.includes(ch) ? '_' : ch;
  return out.replace(/^\.+/, '') || 'file';
}

export function uniqueNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((raw) => {
    const clean = sanitise(raw);
    if (!used.has(clean.toLowerCase())) {
      used.add(clean.toLowerCase());
      return clean;
    }
    const dot = clean.lastIndexOf('.');
    const stem = dot > 0 ? clean.slice(0, dot) : clean;
    const ext = dot > 0 ? clean.slice(dot) : '';
    for (let n = 2; ; n++) {
      const candidate = `${stem} (${n})${ext}`;
      if (!used.has(candidate.toLowerCase())) {
        used.add(candidate.toLowerCase());
        return candidate;
      }
    }
  });
}

export function zipFiles(entries: ZipEntry[]): Uint8Array {
  const names = uniqueNames(entries.map((e) => e.name));
  const files: Zippable = {};
  entries.forEach((e, i) => {
    const name = names[i] as string;
    files[name] = [e.bytes, { level: STORED.test(name) ? 0 : 6 }];
  });
  return zipSync(files);
}
