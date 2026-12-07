/**
 * Every security header the site sends, generated into dist/_headers at build time
 * (see astro.config.mjs) so the header CSP and each workspace's <meta> CSP come from
 * the same directives and can't drift apart.
 *
 * Content pages: strict CSP, no framing at all.
 * Workspaces (/workspace/*): the per-tool <meta> CSP only allows DocifyLab's own files plus
 * the services that tool declares; the header adds a ceiling (own files plus every declared
 * service, never anything else) and frame-ancestors 'self', which a <meta> CSP can't set.
 * Browsers enforce both policies, so the stricter per-tool one wins.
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

/** Header CSP for all workspaces: the union of declared services, framed only by our own pages. */
export const workspaceHeaderCsp = join([
  ...workspaceDirectives(Object.values(serviceOrigins)),
  "frame-ancestors 'self'",
]);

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

/** The Cloudflare static-assets _headers file. Rules apply in order; "! Name" detaches a header set by an earlier rule. */
export function headersFile(): string {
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
    ]),
    block('/workspace/*', [
      '! X-Frame-Options',
      '! Content-Security-Policy',
      'X-Frame-Options: SAMEORIGIN',
      `Content-Security-Policy: ${workspaceHeaderCsp}`,
      'X-Robots-Tag: noindex',
    ]),
    block('/*.wasm', ['Content-Type: application/wasm', 'Cache-Control: public, max-age=31536000, immutable']),
  ].join('\n\n')}\n`;
}
