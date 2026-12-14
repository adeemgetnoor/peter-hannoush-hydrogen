type Handler = () => Promise<Response> | Response;

const ALLOWED_HEADERS = 'Content-Type, X-PH-Customer, X-PH-Timestamp, X-PH-Signature';

function allowedOrigin(request: Request, env: Env) {
  const origin = request.headers.get('Origin') ?? '';
  const list = (env.ALLOWED_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean);
  // Theme preview links (https://<id>.shopifypreview.com) change per share, so allow them by pattern.
  const preview = /^https:\/\/[a-z0-9-]+\.shopifypreview\.com$/.test(origin);
  return list.includes(origin) || preview ? origin : list.includes('*') ? (origin || '*') : '';
}

export function corsHeaders(request: Request, env: Env) {
  const origin = allowedOrigin(request, env);
  return new Headers({
    Vary: 'Origin',
    ...(origin && {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': ALLOWED_HEADERS,
      'Access-Control-Max-Age': '86400',
    }),
  });
}

export function json(request: Request, env: Env, body: unknown, status = 200, cache = 'no-store') {
  const headers = corsHeaders(request, env);
  headers.set('Content-Type', 'application/json');
  headers.set('Cache-Control', cache);
  return new Response(JSON.stringify(body), {status, headers});
}

export function handle(request: Request, env: Env, handlers: Partial<Record<string, Handler>>) {
  const all: Partial<Record<string, Handler>> = {
    OPTIONS: () => new Response(null, {status: 204, headers: corsHeaders(request, env)}),
    ...handlers,
    HEAD: handlers.GET,
  };
  const run = all[request.method] ?? (() => json(request, env, {error: 'Method not allowed'}, 405));
  return run();
}

export async function readJson<T>(request: Request): Promise<Partial<T>> {
  return request.json().then((b) => (b ?? {}) as Partial<T>).catch(() => ({}));
}
