/**
 * The "Saved settings" control added to a tool's options form by setupTool: save the current
 * options under a name, apply or delete a saved set, and apply one named "Default" when the tool
 * opens (unless the page passed its own options in the query string). Stored in localStorage on
 * this device only. Passwords and files are never saved (see src/lib/local/presets.ts).
 */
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
} from '../local/presets';
import { LocalLimitError } from '../local/records';
import { loadPresets, PRESETS_KEY, storePresets } from '../local/storage';
import { presetFrom } from './preset';

type Field = (HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement) & FieldLike;

/** The tool slug of this workspace (set on the page by src/pages/workspace/[slug].astro). */
export function workspaceTool(): string {
  const tagged = document.querySelector<HTMLElement>('[data-tool]')?.dataset.tool;
  return (
    tagged ||
    location.pathname
      .split('/')
      .pop()!
      .replace(/\.html$/, '')
  );
}

function formFields(form: HTMLFormElement): Field[] {
  return [...form.elements].filter(
    (el): el is Field =>
      (el instanceof HTMLInputElement ||
        el instanceof HTMLSelectElement ||
        el instanceof HTMLTextAreaElement) &&
      !el.closest('[data-saved-settings]'),
  );
}

/** Applies saved values and fires input and change on each field that changed. */
export function applyToForm(
  form: HTMLFormElement,
  data: Parameters<typeof applyFields>[1],
): number {
  const changed = applyFields(formFields(form), data);
  for (const el of changed) {
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  return changed.length;
}

let uid = 0;
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string) => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
};

export function setupSavedSettings(form: HTMLFormElement, tool = workspaceTool()): void {
  if (savableFields(formFields(form)).length === 0) return;
  const id = `ss-${++uid}`;

  // A disclosure: most visits never touch saved settings, so they stay folded under the options.
  const box = make('details', 'saved-settings');
  box.dataset.savedSettings = '';
  const h = make('summary', 'ss-title', 'Saved settings');
  h.id = `${id}-h`;
  const body = make('div', 'ss-body');

  const pickLabel = make('label', 'field');
  pickLabel.append('Use saved settings');
  const pick = make('select');
  pickLabel.append(pick);

  const del = make('button', 'btn-quiet ss-delete', 'Delete');
  del.type = 'button';

  const nameLabel = make('label', 'field');
  nameLabel.append('Save these settings as');
  const nameRow = make('div', 'ss-row');
  const name = make('input');
  name.type = 'text';
  name.maxLength = 60;
  name.autocomplete = 'off';
  name.placeholder = DEFAULT_PRESET;
  name.setAttribute('aria-describedby', `${id}-help`);
  const save = make('button', 'btn-quiet', 'Save');
  save.type = 'button';
  nameLabel.append(name);
  nameRow.append(nameLabel, save);

  const help = make('p', 'help');
  help.id = `${id}-help`;
  help.append(
    `Kept in this browser only. Settings named “${DEFAULT_PRESET}” are used each time this tool opens. Passwords are never saved. `,
  );
  const link = make('a', '', 'See everything saved');
  link.href = '/saved';
  link.target = '_top';
  help.append(link);

  const status = make('p', 'help ss-status');
  status.setAttribute('role', 'status');

  const pickRow = make('div', 'ss-row');
  pickRow.append(pickLabel, del);
  body.append(pickRow, nameRow, help, status);
  box.append(h, body);
  form.append(box);

  const say = (text: string) => {
    status.textContent = text;
  };

  const refresh = (selected = pick.value) => {
    const mine = presetsFor(loadPresets(), tool);
    const first = make('option', '', mine.length ? 'Choose…' : 'None saved yet');
    first.value = '';
    pick.replaceChildren(
      first,
      ...mine.map((p) => {
        const o = make('option', '', p.name);
        o.value = p.name;
        return o;
      }),
    );
    pick.disabled = mine.length === 0;
    pick.value = mine.some((p) => p.name === selected) ? selected : '';
    del.disabled = pick.value === '';
    del.setAttribute(
      'aria-label',
      pick.value ? `Delete saved settings “${pick.value}”` : 'Delete saved settings',
    );
  };

  pick.addEventListener('change', () => {
    const p = pick.value ? findPreset(loadPresets(), tool, pick.value) : undefined;
    refresh();
    if (!p) return;
    applyToForm(form, p.data);
    name.value = p.name;
    say(`Applied “${p.name}”.`);
  });

  save.addEventListener('click', () => {
    try {
      const list = upsertPreset(loadPresets(), tool, name.value, readFields(formFields(form)));
      storePresets(list);
      const saved = name.value.replace(/\s+/g, ' ').trim();
      refresh(findPreset(list, tool, saved)?.name);
      say(
        saved.toLowerCase() === DEFAULT_PRESET.toLowerCase()
          ? `Saved “${saved}”. It will be used each time this tool opens.`
          : `Saved “${saved}” on this device.`,
      );
    } catch (err) {
      say(err instanceof LocalLimitError ? err.message : 'These settings couldn’t be saved.');
    }
  });
  name.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      save.click();
    }
  });

  del.addEventListener('click', () => {
    const n = pick.value;
    if (!n) return;
    try {
      storePresets(removePreset(loadPresets(), tool, n));
      refresh('');
      say(`Deleted “${n}”.`);
      (pick.disabled ? name : pick).focus();
    } catch (err) {
      say(err instanceof LocalLimitError ? err.message : 'These settings couldn’t be deleted.');
    }
  });

  // Another tab (or the Saved page) changed the list.
  addEventListener('storage', (e) => {
    if (e.key === null || e.key === PRESETS_KEY) refresh();
  });

  refresh('');

  // Apply "Default" after the tool's own setup has run, unless the page passed options in the URL.
  queueMicrotask(() => {
    if (presetFrom(location.search).size > 0) return;
    const p = findPreset(loadPresets(), tool, DEFAULT_PRESET);
    if (!p) return;
    applyToForm(form, p.data);
    refresh(p.name);
    say(`Using your saved “${p.name}” settings.`);
  });
}
