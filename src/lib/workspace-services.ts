import { readdirSync, readFileSync } from 'node:fs';
import { parse } from 'yaml';

/**
 * Workspace slug → the outside services its tool declares (`services:` in src/content/tools/<slug>.yaml),
 * the same list the workspace's <meta> CSP is built from. Tools that declare none are left out:
 * they get the sealed /workspace/* header policy. Build-time only (reads the file system).
 */
export function declaredServices(dir: string | URL = 'src/content/tools'): Record<string, string[]> {
  const base = typeof dir === 'string' ? dir : dir.pathname;
  return Object.fromEntries(
    readdirSync(base)
      .filter((f) => f.endsWith('.yaml'))
      .map((f) => [f.slice(0, -5), (parse(readFileSync(`${base}/${f}`, 'utf8'))?.services ?? []) as string[]] as const)
      .filter(([, services]) => services.length > 0),
  );
}
