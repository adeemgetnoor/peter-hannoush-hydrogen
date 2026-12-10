import {adminQuery} from '~/lib/admin';

// Google sign-in without Multipass (the store uses new customer accounts on a non-Plus plan).
// Flow: theme -> /api/auth/google -> Google -> /api/auth/google/callback
// -> find/create the Shopify customer (Admin API) -> back to the theme account page
// with a signed session that /api/account accepts (same signature as verifyCustomer).

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const STATE_COOKIE = 'ph_google_state';
export const RETURN_COOKIE = 'ph_google_return';
export const DEFAULT_RETURN = '/pages/account';

export function callbackUrl(request: Request) {
  return `${new URL(request.url).origin}/api/auth/google/callback`;
}

export function storefrontOrigin(env: Env) {
  return (env.STOREFRONT_ORIGIN || `https://${env.PUBLIC_STORE_DOMAIN}`).replace(/\/$/, '');
}

export const SITE_COOKIE = 'ph_google_site';

// The site the shopper started from (theme preview links included), if we trust it.
export function trustedSite(env: Env, origin: string | null | undefined) {
  if (!origin) return '';
  const list = (env.ALLOWED_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean);
  return list.includes(origin) || /^https:\/\/[a-z0-9-]+\.shopifypreview\.com$/.test(origin) ? origin : '';
}

// Only on-site paths; never Shopify's /account (that is Shopify's own login).
export function safeReturn(path: string | null) {
  return path && path.startsWith('/') && !path.startsWith('//') && !path.startsWith('/account') ? path : DEFAULT_RETURN;
}

export function authorizeUrl(env: Env, request: Request, state: string) {
  const q = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: callbackUrl(request),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    access_type: 'online',
    prompt: 'select_account',
  });
  return `${AUTH_URL}?${q}`;
}

export function readCookies(request: Request) {
  return Object.fromEntries(
    (request.headers.get('Cookie') ?? '')
      .split(';')
      .map((c) => c.trim().split('='))
      .filter(([k]) => k)
      .map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]),
  ) as Record<string, string>;
}

export function cookie(name: string, value: string, maxAge: number) {
  return `${name}=${encodeURIComponent(value)}; Path=/api/auth; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

type GoogleIdentity = {sub: string; email: string; email_verified?: boolean; given_name?: string; family_name?: string; aud: string; iss: string; exp: number};

// The ID token comes straight from Google's token endpoint over TLS, so its claims are trusted;
// we still check audience, issuer, expiry and a verified email.
export async function exchangeCode(env: Env, request: Request, code: string): Promise<GoogleIdentity | null> {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: {'Content-Type': 'application/x-www-form-urlencoded'},
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: callbackUrl(request),
      grant_type: 'authorization_code',
    }),
  });
  const body = (await res.json().catch(() => ({}))) as {id_token?: string};
  const part = body.id_token?.split('.')[1];
  if (!res.ok || !part) return null;
  const json = atob(part.replace(/-/g, '+').replace(/_/g, '/'));
  const id = JSON.parse(new TextDecoder().decode(Uint8Array.from(json, (c) => c.charCodeAt(0)))) as GoogleIdentity;
  const ok =
    id.aud === env.GOOGLE_CLIENT_ID &&
    ['accounts.google.com', 'https://accounts.google.com'].includes(id.iss) &&
    id.exp * 1000 > Date.now() &&
    id.email_verified !== false &&
    !!id.email;
  return ok ? id : null;
}

const FIND = `query($q:String!){customers(first:1,query:$q){nodes{id firstName lastName}}}`;
const CREATE = `mutation($i:CustomerInput!){customerCreate(input:$i){customer{id firstName lastName} userErrors{message}}}`;

type Customer = {id: string; firstName: string | null; lastName: string | null};

export async function findOrCreateCustomer(env: Env, id: GoogleIdentity): Promise<Customer | null> {
  const email = id.email.toLowerCase();
  const found = await adminQuery<{customers: {nodes: Customer[]}}>(env, FIND, {q: `email:"${email.replace(/"/g, '')}"`});
  const existing = found.data?.customers.nodes[0];
  if (existing) return existing;
  const made = await adminQuery<{customerCreate: {customer: Customer | null}}>(env, CREATE, {
    i: {email, firstName: id.given_name ?? '', lastName: id.family_name ?? '', note: 'Signed up with Google'},
  });
  return made.data?.customerCreate.customer ?? null;
}

async function hmacHex(secret: string, message: string) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Same format verifyCustomer() checks: X-PH-Customer / X-PH-Timestamp / X-PH-Signature.
export async function signSession(env: Env, customerGid: string) {
  const id = customerGid.split('/').pop() ?? '';
  const ts = String(Math.floor(Date.now() / 1000));
  return {id, ts, sig: await hmacHex(env.PH_API_SECRET, `${id}:${ts}`)};
}

export function toBase64Url(value: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
