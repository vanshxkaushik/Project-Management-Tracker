import {createHash, createHmac, timingSafeEqual} from 'node:crypto';

const cookieName = '__Host-warehouse-pilot-editor';
const sessionLifetime = 8 * 60 * 60;
const cookieAttributes = 'Path=/; Secure; HttpOnly; SameSite=Strict';
const responseHeaders = {
  'Cache-Control':'no-store',
  'Content-Security-Policy':"default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  'X-Content-Type-Options':'nosniff'
};

const hash = value => createHash('sha256').update(value).digest();
const sign = (expires, key) => createHmac('sha256', key).update(`warehouse-pilot-editor:${expires}`).digest('base64url');
const now = () => Math.floor(Date.now() / 1000);

export function isEditor(request, key) {
  if (!key) return false;
  const cookie = request.headers.get('Cookie')?.split(';').map(part => part.trim())
    .find(part => part.startsWith(`${cookieName}=`));
  const match = cookie?.slice(cookieName.length + 1).match(/^(\d+)\.([A-Za-z0-9_-]{43})$/);
  if (!match) return false;
  const [, expires, signature] = match;
  return Number(expires) > now() && timingSafeEqual(Buffer.from(signature), Buffer.from(sign(expires, key)));
}

function signInPage(returnTo, invalid = false) {
  const message = invalid ? '<p role="alert">The editor key was incorrect.</p>' : '';
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Warehouse Pilot editor sign-in</title><link rel="stylesheet" href="/styles.css"></head>
<body><main class="panel panel-body">
<h1>Warehouse Pilot editor sign-in</h1>
${message}
<form method="post" action="/api/editor" class="fields">
<input type="hidden" name="return_to" value="${returnTo}">
<label>Editor key<input type="password" name="key" autocomplete="current-password" maxlength="256" required></label>
<button class="button primary" type="submit">Sign in</button>
</form>
<p><a href="${returnTo}">Return to the tracker</a></p>
</main></body></html>`;
  return new Response(html, {
    status:invalid ? 401 : 200,
    headers:{...responseHeaders, 'Content-Type':'text/html; charset=utf-8'}
  });
}

const safeReturn = value => typeof value === 'string' && /^\/(?:#[a-z-]+)?$/.test(value) ? value : '/';

export async function signIn(request, key) {
  if (!key) return new Response('Editor sign-in is unavailable.', {status:404, headers:responseHeaders});
  const url = new URL(request.url);
  if (request.method === 'GET') return signInPage(safeReturn(url.searchParams.get('return_to')));
  if (request.method !== 'POST') {
    return new Response(null, {status:405, headers:{...responseHeaders, Allow:'GET, POST'}});
  }
  if (request.headers.get('Origin') !== url.origin) {
    return new Response(null, {status:403, headers:responseHeaders});
  }
  if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/x-www-form-urlencoded') {
    return new Response(null, {status:415, headers:responseHeaders});
  }
  const body = new URLSearchParams(await request.text());
  const candidate = body.get('key');
  const returnTo = safeReturn(body.get('return_to'));
  if (!candidate || candidate.length > 256 || !timingSafeEqual(hash(candidate), hash(key))) {
    return signInPage(returnTo, true);
  }
  const expires = now() + sessionLifetime;
  const cookie = `${cookieName}=${expires}.${sign(expires, key)}; ${cookieAttributes}; Max-Age=${sessionLifetime}`;
  return new Response(null, {status:303, headers:{...responseHeaders, Location:returnTo, 'Set-Cookie':cookie}});
}
