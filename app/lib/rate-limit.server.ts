// Best-effort per-IP throttle on the Workers Cache API. The cache is per data center and the counter is not
// atomic, so this slows scripted abuse (password guessing, account lookups, form spam) rather than giving an
// exact limit. Per-account login lockout in api.auth.login is the hard control for password guessing.
function clientIp(request: Request) {
  return (
    request.headers.get('oxygen-buyer-ip') ||
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  );
}

/** True when this IP has made more than `limit` requests to `bucket` in the current window. */
export async function isRateLimited(request: Request, bucket: string, limit: number, windowSeconds: number) {
  try {
    const cache = await caches.open('ph-rate-limit');
    const window = Math.floor(Date.now() / 1000 / windowSeconds);
    const key = new Request(`https://rate-limit.invalid/${bucket}/${encodeURIComponent(clientIp(request))}/${window}`);
    const hit = await cache.match(key);
    const count = (hit ? Number(await hit.text()) || 0 : 0) + 1;
    await cache.put(
      key,
      new Response(String(count), {headers: {'Cache-Control': `max-age=${windowSeconds}`}}),
    );
    return count > limit;
  } catch {
    return false;
  }
}
