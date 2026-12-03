import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hex as contrast } from 'wcag-contrast';

const css = readFileSync(new URL('../../src/styles/global.css', import.meta.url), 'utf8');

function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  const body = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2]]));
}

const themes = { light: block(':root'), dark: block(':root[data-theme="dark"]') };
const cats = ['organize', 'optimize', 'convert', 'edit', 'security', 'research', 'methods', 'ai'];

describe.each(Object.entries(themes))('%s theme', (_, t) => {
  it.each([
    ['ink', 'bg'], ['ink', 'surface'], ['ink', 'raised'],
    ['ink-2', 'bg'], ['ink-2', 'surface'], ['ink-2', 'raised'],
    ['action', 'bg'], ['action', 'raised'], ['action-ink', 'action'],
    ['danger', 'bg'], ['danger', 'surface'],
  ])('text %s on %s ≥ 4.5:1', (fg, bg) => {
    expect(contrast(t[fg], t[bg])).toBeGreaterThanOrEqual(4.5);
  });

  it.each(cats)('category %s on surface ≥ 3:1 (UI marks)', (c) => {
    expect(contrast(t[`cat-${c}`], t.surface)).toBeGreaterThanOrEqual(3);
  });
});
