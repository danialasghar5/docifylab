/**
 * Every security header the site sends, generated into dist/_headers at build time
 * (see astro.config.mjs) so the header CSP and each workspace's <meta> CSP come from
 * the same directives and can't drift apart.
 *
 * Content pages: strict CSP, no framing at all.
 * Workspaces (/workspace/*): the header CSP is the same policy as the tool's <meta> CSP plus
 * frame-ancestors 'self', which a <meta> CSP can't set. Sealed tools get connect-src 'self' from
 * the /workspace/* rule; a tool that declares outside services (reference lookups) gets its own
 * rule that swaps in a policy naming only those services.
 */
import { serviceOrigins } from './site';

const join = (d: string[]) => d.join('; ');

/** Directives shared by the workspace <meta> CSP and the workspace header ceiling. */
export function workspaceDirectives(connect: string[]): string[] {
  return [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self' data:",
    `connect-src ${["'self'", ...connect].join(' ')}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ];
}

/** The <meta> CSP for one tool's workspace: only the services it declares. */
export function workspaceMetaCsp(services: string[] = []): string {
  return join(workspaceDirectives(services.map((s) => serviceOrigins[s]).filter(Boolean) as string[]));
}

/** Header CSP for one workspace: its <meta> policy, framed only by our own pages. Sealed when services is empty. */
export function workspaceHeaderCsp(services: string[] = []): string {
  return `${workspaceMetaCsp(services)}; frame-ancestors 'self'`;
}

/**
 * Content pages (everything outside /workspace/). Cloudflare Web Analytics loads its beacon
 * from static.cloudflareinsights.com and reports to cloudflareinsights.com; it is never loaded
 * in a workspace. Inline style attributes are used throughout the markup; there are no inline
 * scripts (vite assetsInlineLimit is 0).
 *
 * When AdSense goes live (PUBLIC_ADS=on plus its script), add Google's ad origins to script-src,
 * img-src, frame-src and connect-src here, and update /privacy first (see §7 of PROJECT_PLAN.md).
 */
export const contentCsp = join([
  "default-src 'self'",
  "script-src 'self' https://static.cloudflareinsights.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self' https://cloudflareinsights.com",
  "frame-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  'upgrade-insecure-requests',
]);

export const permissionsPolicy =
  'camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), bluetooth=()';

export const HTML_CACHE = 'public, max-age=0, must-revalidate, no-transform';
/** Hashed build output and vendored WASM never change under the same name. */
const IMMUTABLE = 'public, max-age=31536000, immutable';

/**
 * The Cloudflare static-assets _headers file. Rules apply in order; "! Name" detaches a header set by
 * an earlier rule. `workspaceServices` maps a workspace slug to the services its tool declares
 * (see declaredServices in workspace-services.ts); every other workspace stays sealed.
 */
export function headersFile(workspaceServices: Record<string, string[]> = {}): string {
  const block = (path: string, lines: string[]) => [path, ...lines.map((l) => `  ${l}`)].join('\n');
  return `${[
    block('/*', [
      'X-Content-Type-Options: nosniff',
      'Referrer-Policy: strict-origin-when-cross-origin',
      `Permissions-Policy: ${permissionsPolicy}`,
      'Strict-Transport-Security: max-age=31536000; includeSubDomains',
      'Cross-Origin-Opener-Policy: same-origin',
      'X-Frame-Options: DENY',
      `Content-Security-Policy: ${contentCsp}`,
      // no-transform stops Cloudflare rewriting HTML at the edge. Its automatic Web Analytics
      // setup injects a second beacon into every page, workspaces included (where the CSP blocks
      // it); with this, only our own snippet on content pages runs. Same caching as the default.
      `Cache-Control: ${HTML_CACHE}`,
    ]),
    block('/workspace/*', [
      '! X-Frame-Options',
      '! Content-Security-Policy',
      'X-Frame-Options: SAMEORIGIN',
      `Content-Security-Policy: ${workspaceHeaderCsp()}`,
      'X-Robots-Tag: noindex',
    ]),
    ...Object.entries(workspaceServices)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([slug, services]) =>
        block(`/workspace/${slug}`, ['! Content-Security-Policy', `Content-Security-Policy: ${workspaceHeaderCsp(services)}`]),
      ),
    block('/_astro/*', ['! Cache-Control', `Cache-Control: ${IMMUTABLE}`]),
    block('/*.wasm', ['Content-Type: application/wasm', '! Cache-Control', `Cache-Control: ${IMMUTABLE}`]),
  ].join('\n\n')}\n`;
}
