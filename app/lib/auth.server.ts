import {adminQuery} from '~/lib/admin.server';

const MAX_AGE_SECONDS = 60 * 60 * 12;
const RESET_AGE_SECONDS = 60 * 60;
const PBKDF2_ITERATIONS = 100000;
export const MIN_PASSWORD_LENGTH = 8;

const VALID_AFTER_QUERY = `
  query CustomerValidAfter($id: ID!) {
    customer(id: $id) {
      id
      validAfter: metafield(namespace: "ph_auth", key: "valid_after") { value }
    }
  }
`;

function toHex(bytes: Uint8Array) {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex: string) {
  const pairs = hex.match(/.{1,2}/g) ?? [];
  return Uint8Array.from(pairs.map((p) => parseInt(p, 16)));
}

export function encodeBase64Url(value: unknown) {
  const bytes = new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value));
  const bin = [...bytes].map((b) => String.fromCharCode(b)).join('');
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeBase64Url(value: string) {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  const raw = atob(padded);
  return new TextDecoder().decode(Uint8Array.from(raw, (c) => c.charCodeAt(0)));
}

async function hmacHex(secret: string, message: string) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return toHex(new Uint8Array(sig));
}

function safeEqual(a: string, b: string) {
  const diff = [...a].reduce((acc, ch, i) => acc | (ch.charCodeAt(0) ^ (b.charCodeAt(i) || 0)), a.length ^ b.length);
  return diff === 0;
}

export function numericCustomerId(gid: string) {
  return String(gid ?? '').replace('gid://shopify/Customer/', '');
}

export async function verifyCustomer(request: Request, env: Env): Promise<string | null> {
  const id = request.headers.get('X-PH-Customer') ?? '';
  const ts = request.headers.get('X-PH-Timestamp') ?? '';
  const signature = (request.headers.get('X-PH-Signature') ?? '').toLowerCase();
  const age = Math.floor(Date.now() / 1000) - Number(ts);
  const wellFormed = /^\d+$/.test(id) && /^\d+$/.test(ts) && age >= -300 && age <= MAX_AGE_SECONDS && !!env.PH_API_SECRET;
  const expected = wellFormed ? await hmacHex(env.PH_API_SECRET, `${id}:${ts}`) : '';
  if (!wellFormed || !safeEqual(expected, signature)) return null;
  const gid = `gid://shopify/Customer/${id}`;
  // Tokens signed before the last password change or reset are no longer accepted. Fails closed.
  const {data, error} = await adminQuery<{customer: {id: string; validAfter: {value: string} | null} | null}>(
    env,
    VALID_AFTER_QUERY,
    {id: gid},
  );
  if (error || !data?.customer) return null;
  const validAfter = Number(data.customer.validAfter?.value ?? 0) || 0;
  return Number(ts) >= validAfter ? gid : null;
}

/** Metafield that revokes every sign-in token issued before now. Add it to any password change. */
export function revokeSessionsField() {
  return {
    namespace: 'ph_auth',
    key: 'valid_after',
    type: 'single_line_text_field',
    value: String(Math.floor(Date.now() / 1000)),
  };
}

/** Short fingerprint of the stored password hash. A reset token carries it, so it stops working once the password changes. */
export async function passwordFingerprint(env: Env, storedHash: string | null | undefined) {
  return (await hmacHex(env.PH_API_SECRET, `pv:${storedHash ?? ''}`)).slice(0, 16);
}

export async function signCustomer(
  env: Env,
  payload: {id: string; first?: string; last?: string; email?: string},
) {
  const id = numericCustomerId(payload.id);
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = await hmacHex(env.PH_API_SECRET, `${id}:${ts}`);
  return {
    id,
    ts,
    sig,
    first: payload.first ?? '',
    last: payload.last ?? '',
    email: payload.email ?? '',
  };
}

async function pbkdf2Hex(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number) {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    {name: 'PBKDF2', hash: 'SHA-256', salt, iterations},
    baseKey,
    256,
  );
  return toHex(new Uint8Array(bits));
}

export async function hashPassword(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2Hex(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${toHex(salt)}$${hash}`;
}

export async function verifyPassword(password: string, stored: string) {
  const [scheme, iterRaw, saltHex, expectedHex] = String(stored ?? '').split('$');
  const iterations = Number(iterRaw);
  const valid =
    scheme === 'pbkdf2' &&
    iterations >= 10000 &&
    iterations <= 500000 &&
    /^[0-9a-f]+$/i.test(saltHex ?? '') &&
    /^[0-9a-f]+$/i.test(expectedHex ?? '');
  const actual = valid ? await pbkdf2Hex(password, fromHex(saltHex), iterations) : '';
  return valid && safeEqual(actual.toLowerCase(), expectedHex.toLowerCase());
}

export async function signToken(env: Env, payload: Record<string, unknown>, ttlSeconds = RESET_AGE_SECONDS) {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const encoded = encodeBase64Url({...payload, exp});
  const sig = await hmacHex(env.PH_API_SECRET, encoded);
  return `${encoded}.${sig}`;
}

export async function verifyToken<T extends Record<string, unknown>>(env: Env, token: string): Promise<(T & {exp: number}) | null> {
  const [encoded = '', sig = ''] = String(token ?? '').split('.');
  const validParts = Boolean(encoded && sig && env.PH_API_SECRET);
  const expected = validParts ? await hmacHex(env.PH_API_SECRET, encoded) : '';
  const sigOk = validParts && safeEqual(expected, sig.toLowerCase());
  const parsed = sigOk ? parseTokenJson<T & {exp: number}>(encoded) : null;
  const notExpired = Boolean(parsed && Number(parsed.exp) >= Math.floor(Date.now() / 1000));
  return sigOk && notExpired ? parsed : null;
}

function parseTokenJson<T>(encoded: string): T | null {
  try {
    return JSON.parse(decodeBase64Url(encoded)) as T;
  } catch {
    return null;
  }
}

export function isAllowedOrigin(origin: string, env: Env) {
  const list = (env.ALLOWED_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean);
  // Exact origins only: '*' must never let an arbitrary site receive sign-in tokens or reset links.
  return Boolean(origin) && origin !== '*' && list.includes(origin);
}
