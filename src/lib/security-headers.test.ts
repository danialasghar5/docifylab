import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contentCsp, headersFile, workspaceHeaderCsp, workspaceMetaCsp } from './security-headers';
import { declaredServices } from './workspace-services';

const directive = (csp: string, name: string) =>
  csp.split('; ').find((d) => d === name || d.startsWith(`${name} `));

describe('workspace CSP', () => {
  it("a sealed tool can only connect to DocifyLab's own origin", () => {
    expect(directive(workspaceMetaCsp(), 'connect-src')).toBe("connect-src 'self'");
  });

  it('a reference tool adds only the services it declares', () => {
    expect(directive(workspaceMetaCsp(['Crossref', 'OpenAlex']), 'connect-src')).toBe(
      "connect-src 'self' https://api.crossref.org https://api.openalex.org",
    );
    expect(directive(workspaceMetaCsp(['Unknown']), 'connect-src')).toBe("connect-src 'self'");
  });

  it('a sealed workspace header allows only our own origin and our own framing', () => {
    const csp = workspaceHeaderCsp();
    expect(directive(csp, 'connect-src')).toBe("connect-src 'self'");
    expect(directive(csp, 'frame-ancestors')).toBe("frame-ancestors 'self'");
    expect(directive(csp, 'form-action')).toBe("form-action 'none'");
    expect(csp).not.toMatch(/https:|\*|'unsafe-eval'/);
  });

  it('a reference workspace header is its meta policy plus frame-ancestors', () => {
    expect(workspaceHeaderCsp(['Crossref', 'OpenAlex'])).toBe(
      `${workspaceMetaCsp(['Crossref', 'OpenAlex'])}; frame-ancestors 'self'`,
    );
  });
});

describe('content page CSP', () => {
  it('allows Cloudflare Web Analytics and nothing else from outside', () => {
    const external = [...contentCsp.matchAll(/https:\/\/[^\s;]+/g)].map((m) => m[0]);
    expect(external.sort()).toEqual(['https://cloudflareinsights.com', 'https://static.cloudflareinsights.com']);
    expect(directive(contentCsp, 'frame-ancestors')).toBe("frame-ancestors 'none'");
    expect(directive(contentCsp, 'object-src')).toBe("object-src 'none'");
    expect(contentCsp).not.toMatch(/'unsafe-eval'|script-src[^;]*'unsafe-inline'/);
  });
});

describe('_headers file', () => {
  const services = declaredServices();
  const file = headersFile(services);
  const rule = (path: string) => {
    const at = file.indexOf(`\n${path}\n`);
    return at < 0 ? undefined : file.slice(at + 1).split('\n\n')[0]!;
  };
  const csp = (r: string) => r.split('\n').find((l) => l.includes('Content-Security-Policy:'))!;

  it('only the reference-lookup tools declare outside services, all known ones', () => {
    expect(Object.keys(services).sort()).toEqual([
      'check-references',
      'extract-references-from-pdf',
      'pdf-to-bibtex',
      'reference-converter',
    ]);
    for (const slug of Object.keys(services)) expect(existsSync(`src/tools/${slug}.astro`), slug).toBe(true);
  });

  it('seals every workspace by default and opens Crossref/OpenAlex only on reference workspaces', () => {
    expect(csp(rule('/workspace/*')!)).toContain("connect-src 'self';");
    for (const slug of ['compress-pdf', 'merge-pdf', 'redact-image', 'find-personal-data-in-pdf'])
      expect(rule(`/workspace/${slug}`), slug).toBeUndefined();
    for (const slug of Object.keys(services)) {
      const r = rule(`/workspace/${slug}`)!;
      expect(r.indexOf('! Content-Security-Policy'), slug).toBeGreaterThan(-1);
      expect(r.indexOf('! Content-Security-Policy')).toBeLessThan(r.indexOf('Content-Security-Policy:'));
      expect(csp(r)).toContain("connect-src 'self' https://api.crossref.org https://api.openalex.org;");
    }
    expect(file.match(/api\.crossref\.org/g)).toHaveLength(Object.keys(services).length);
  });

  it('detaches the page CSP and frame denial on workspaces before setting their own', () => {
    const ws = file.slice(file.indexOf('/workspace/*'));
    expect(ws.indexOf('! Content-Security-Policy')).toBeLessThan(ws.indexOf('Content-Security-Policy:'));
    expect(ws.indexOf('! X-Frame-Options')).toBeLessThan(ws.indexOf('X-Frame-Options:'));
    expect(ws).toContain('X-Frame-Options: SAMEORIGIN');
    expect(file.indexOf('/*\n')).toBeLessThan(file.indexOf('/workspace/*'));
  });
  it('stops edge HTML rewriting everywhere and keeps long caching only for hashed files', () => {
    expect(file).toContain('Cache-Control: public, max-age=0, must-revalidate, no-transform');
    for (const path of ['/_astro/*', '/*.wasm']) {
      const rule = file.slice(file.indexOf(`${path}\n`)).split('\n\n')[0]!;
      expect(rule.indexOf('! Cache-Control'), path).toBeGreaterThan(-1);
      expect(rule.indexOf('! Cache-Control')).toBeLessThan(rule.indexOf('Cache-Control: public, max-age=31536000, immutable'));
    }
  });
  it('sets the baseline headers on every route', () => {
    for (const h of [
      'X-Content-Type-Options: nosniff',
      'Referrer-Policy: strict-origin-when-cross-origin',
      'Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()',
      'X-Frame-Options: DENY',
      'Strict-Transport-Security: max-age=31536000',
    ])
      expect(file).toContain(h);
  });
});

describe('analytics never reaches a workspace', () => {
  it('the workspace layout and pages do not use the analytics token or the content layout', () => {
    const files = [
      'src/layouts/Workspace.astro',
      ...readdirSync('src/pages/workspace').map((f) => `src/pages/workspace/${f}`),
    ];
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      expect(src, f).not.toMatch(/PUBLIC_CF_ANALYTICS_TOKEN|cloudflareinsights|layouts\/Base/);
    }
  });
});
