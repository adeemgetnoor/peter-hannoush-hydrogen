const MAX_AGE_SECONDS = 60 * 60 * 12;

async function hmacHex(secret: string, message: string) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function safeEqual(a: string, b: string) {
  const diff = [...a].reduce((acc, ch, i) => acc | (ch.charCodeAt(0) ^ (b.charCodeAt(i) || 0)), a.length ^ b.length);
  return diff === 0;
}

export async function verifyCustomer(request: Request, env: Env): Promise<string | null> {
  const id = request.headers.get('X-PH-Customer') ?? '';
  const ts = request.headers.get('X-PH-Timestamp') ?? '';
  const signature = (request.headers.get('X-PH-Signature') ?? '').toLowerCase();
  const age = Math.floor(Date.now() / 1000) - Number(ts);
  const wellFormed = /^\d+$/.test(id) && /^\d+$/.test(ts) && age >= -300 && age <= MAX_AGE_SECONDS && !!env.PH_API_SECRET;
  const expected = wellFormed ? await hmacHex(env.PH_API_SECRET, `${id}:${ts}`) : '';
  return wellFormed && safeEqual(expected, signature) ? `gid://shopify/Customer/${id}` : null;
}
