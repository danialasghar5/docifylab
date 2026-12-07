/**
 * Landing pages that reuse another tool's workspace with options filled in (for example
 * /compress-pdf-to-500kb on the compress-pdf workspace). The page's YAML names the workspace and a
 * preset; the page embeds /workspace/<island>?<preset>, and the workspace applies the query string
 * to its options form on load. The user can still change every option afterwards.
 */

export interface WorkspaceRef {
  /** Slug of the workspace to embed; defaults to the page's own slug. */
  workspace?: string;
  /** Option values for that workspace's form, keyed by field name. */
  preset?: Record<string, string>;
}

/** The workspace a tool page embeds. */
export function islandOf(slug: string, data: WorkspaceRef): string {
  return data.workspace ?? slug;
}

/** True for landing pages that borrow another tool's workspace (kept out of grids and menus). */
export function isVariant(slug: string, data: WorkspaceRef): boolean {
  return islandOf(slug, data) !== slug;
}

/** The iframe src for a tool page: /workspace/<island> plus the preset as a query string. */
export function workspaceSrc(slug: string, data: WorkspaceRef): string {
  const query = new URLSearchParams(data.preset ?? {}).toString();
  return `/workspace/${islandOf(slug, data)}${query ? `?${query}` : ''}`;
}

/** Field names and values from a query string, first value per name, blank names dropped. */
export function presetFrom(search: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of new URLSearchParams(search)) {
    if (k && !out.has(k)) out.set(k, v);
  }
  return out;
}

/** Field types a preset may set; never passwords or files. */
const SETTABLE = new Set(['radio', 'checkbox', 'number', 'text', 'select-one']);

/**
 * Applies a preset to a form: checks the matching radio, ticks checkboxes for "on" (unticks for
 * anything else), and fills number/text inputs and selects. Unknown names and values are ignored.
 * Fires one change event so revealed fields and summaries update. Returns the names applied.
 */
export function applyPreset(form: HTMLFormElement, search: string): string[] {
  const applied: string[] = [];
  for (const [name, value] of presetFrom(search)) {
    const fields = [...form.elements].filter(
      (el): el is HTMLInputElement | HTMLSelectElement =>
        (el instanceof HTMLInputElement || el instanceof HTMLSelectElement) &&
        el.name === name &&
        SETTABLE.has(el.type),
    );
    let hit = false;
    for (const el of fields) {
      if (el instanceof HTMLInputElement && el.type === 'radio') {
        if (el.value === value) {
          el.checked = true;
          hit = true;
        }
      } else if (el instanceof HTMLInputElement && el.type === 'checkbox') {
        el.checked = value === 'on';
        hit = true;
      } else if (el instanceof HTMLSelectElement) {
        if ([...el.options].some((o) => o.value === value)) {
          el.value = value;
          hit = true;
        }
      } else {
        el.value = value;
        hit = true;
      }
    }
    if (hit) applied.push(name);
  }
  if (applied.length) form.dispatchEvent(new Event('change', { bubbles: true }));
  return applied;
}
