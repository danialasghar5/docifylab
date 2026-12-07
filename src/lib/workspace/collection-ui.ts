/**
 * "Save to collection" under a reference tool's result: adds the CSL-JSON the tool produced to a
 * new or existing collection in this browser's IndexedDB. Entries already in the collection
 * (same DOI, else same title and year) are skipped.
 */
import {
  addToCollection,
  cleanCollectionName,
  findCollectionByName,
  newCollection,
  toCslRecords,
} from '../local/collections';
import { LocalLimitError } from '../local/records';
import { listCollections, saveCollection } from '../local/storage';

let uid = 0;
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string) => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
};

const NEW = '';
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Fills `box` with the save controls for `items`; empties it when there are none. */
export function renderCollectionSave(box: HTMLElement, items: readonly unknown[]): void {
  const cslItems = toCslRecords(items);
  box.replaceChildren();
  box.hidden = cslItems.length === 0;
  if (box.hidden) return;
  const id = `col-${++uid}`;
  box.setAttribute('aria-labelledby', `${id}-h`);

  const h = make('h3', 'ref-save-title', 'Save to collection');
  h.id = `${id}-h`;
  const intro = make(
    'p',
    'ref-note',
    `Keep ${plural(cslItems.length, 'reference')} in a collection in this browser, to export later as BibTeX or CSL-JSON. Entries already in the collection are skipped.`,
  );

  const pickLabel = make('label', 'field');
  pickLabel.append('Collection');
  const pick = make('select');
  pickLabel.append(pick);

  const nameLabel = make('label', 'field');
  nameLabel.append('Name for the new collection');
  const name = make('input', 'ref-save-name');
  name.type = 'text';
  name.maxLength = 80;
  name.autocomplete = 'off';
  nameLabel.append(name);

  const save = make('button', 'btn-quiet', 'Save to collection');
  save.type = 'button';
  const row = make('div', 'ref-save-row');
  row.append(pickLabel, nameLabel, save);

  const status = make('p', 'ref-save-status');
  status.setAttribute('role', 'status');
  box.append(h, intro, row, status);

  const sync = () => {
    nameLabel.hidden = pick.value !== NEW;
  };
  const load = async (selected = pick.value) => {
    try {
      const list = await listCollections();
      const first = make('option', '', 'New collection');
      first.value = NEW;
      pick.replaceChildren(
        first,
        ...list.map((c) => {
          const o = make(
            'option',
            '',
            `${c.name} (${plural(c.csl_json.length, 'entry', 'entries')})`,
          );
          o.value = c.id;
          return o;
        }),
      );
      pick.value = list.some((c) => c.id === selected) ? selected : NEW;
    } catch {
      // Storage blocked: only "New collection" is offered, and saving says why it fails.
      const first = make('option', '', 'New collection');
      first.value = NEW;
      pick.replaceChildren(first);
    }
    sync();
  };
  pick.addEventListener('change', sync);
  name.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      save.click();
    }
  });

  save.addEventListener('click', async () => {
    save.disabled = true;
    try {
      const list = await listCollections();
      let target = pick.value === NEW ? undefined : list.find((c) => c.id === pick.value);
      if (!target && pick.value === NEW)
        target = findCollectionByName(list, cleanCollectionName(name.value));
      let message: string;
      let savedId: string;
      if (target) {
        const r = addToCollection(target, cslItems);
        await saveCollection(r.collection);
        savedId = r.collection.id;
        message = `Added ${plural(r.added, 'entry', 'entries')} to “${r.collection.name}”${r.duplicates ? `; ${plural(r.duplicates, 'was', 'were')} already there` : ''}.`;
      } else {
        const c = newCollection(name.value, cslItems, list.length);
        await saveCollection(c);
        savedId = c.id;
        const dup = cslItems.length - c.csl_json.length;
        message = `Saved ${plural(c.csl_json.length, 'entry', 'entries')} in the new collection “${c.name}”${dup ? ` (${plural(dup, 'duplicate')} left out)` : ''}.`;
      }
      await load(savedId);
      const link = make('a', '', 'See your collections');
      link.href = '/saved#collections';
      link.target = '_top';
      status.replaceChildren(`${message} `, link);
    } catch (err) {
      console.error('[DocifyLab]', err);
      status.textContent =
        err instanceof LocalLimitError
          ? err.message
          : 'The collection couldn’t be saved on this device.';
    } finally {
      save.disabled = false;
    }
  });

  void load(NEW);
}
