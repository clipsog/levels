/**
 * Content Security Policy for the Levels app.
 *
 * Plaid Link loads from https://cdn.plaid.com (script) and renders its iframe
 * from the same origin. Link also talks to the Plaid API environment
 * (sandbox / development / production). The Levels server is localhost-only,
 * so the CSP is narrow: self + cdn.plaid.com + the configured Plaid API host.
 *
 * Applied by the Express server (dist on 8787) and by a Vite middleware
 * (dev server on 5176) so Plaid Link loads in both modes.
 */

const PLAID_CDN = 'https://cdn.plaid.com';

function plaidApiHost() {
  const env = (process.env.PLAID_ENV ?? 'sandbox').toLowerCase();
  const hosts = {
    sandbox: 'https://sandbox.plaid.com',
    development: 'https://development.plaid.com',
    production: 'https://production.plaid.com',
  };
  return hosts[env] ?? hosts.sandbox;
}

export function cspHeader() {
  const apiHost = plaidApiHost();
  const directives = [
    "default-src 'self'",
    `script-src 'self' ${PLAID_CDN}`,
    `style-src 'self' 'unsafe-inline'`,
    `img-src 'self' data: blob:`,
    `connect-src 'self' ${apiHost} ${PLAID_CDN}`,
    `frame-src ${PLAID_CDN}`,
    `child-src ${PLAID_CDN}`,
    `font-src 'self'`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `frame-ancestors 'none'`,
  ];
  return directives.join('; ');
}

/** Express middleware: set CSP on HTML responses. */
export function cspMiddleware(_req, res, next) {
  const send = res.send;
  res.send = function (body) {
    if (typeof body === 'string' && (body.includes('<html') || body.includes('<!DOCTYPE'))) {
      res.setHeader('Content-Security-Policy', cspHeader());
    }
    return send.call(this, body);
  };
  next();
}
