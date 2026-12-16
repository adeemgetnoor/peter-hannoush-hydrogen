export type RecaptchaCheck = {
  status: number;
  checks: {googleAccepted: boolean; hostnameMatched: boolean; actionMatched: boolean; scoreMetThreshold: boolean; fresh: boolean};
};

/** Shared by booking enforcement and the Development-only check. Never logs credentials or tokens. */
export async function checkRecaptcha(request: Request, env: Env, token: unknown, action: string): Promise<RecaptchaCheck> {
  const checks = {googleAccepted: false, hostnameMatched: false, actionMatched: false, scoreMetThreshold: false, fresh: false};
  const fail = (status: number): RecaptchaCheck => ({status, checks});
  const hosts = (env.RECAPTCHA_ALLOWED_HOSTNAMES ?? '').split(',').map(h => h.trim().toLowerCase()).filter(Boolean);
  const threshold = Number(env.RECAPTCHA_MIN_SCORE ?? '0.5');
  if (!env.RECAPTCHA_SECRET_KEY || !hosts.length || !Number.isFinite(threshold) || threshold < 0 || threshold > 1) return fail(503);
  const origin = request.headers.get('Origin');
  if (!origin) return fail(403);
  let host: string;
  try { host = new URL(origin).hostname.toLowerCase(); } catch { return fail(403); }
  if (!hosts.includes(host) || typeof token !== 'string' || !token || token.length > 8192) return fail(403);
  try {
    const response = await fetch('https://www.google.com/recaptcha/api/siteverify', {
      method: 'POST',
      body: new URLSearchParams({secret: env.RECAPTCHA_SECRET_KEY, response: token}),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return fail(503);
    const result = await response.json() as {success?: boolean; action?: string; hostname?: string; score?: number; challenge_ts?: string; 'error-codes'?: string[]};
    const age = Date.now() - Date.parse(result.challenge_ts ?? '');
    checks.googleAccepted = result.success === true && !result['error-codes']?.length;
    checks.hostnameMatched = result.hostname?.toLowerCase() === host;
    checks.actionMatched = result.action === action;
    checks.scoreMetThreshold = typeof result.score === 'number' && result.score >= threshold && result.score <= 1;
    checks.fresh = Number.isFinite(age) && age >= -30000 && age <= 120000;
    return {status: Object.values(checks).every(Boolean) ? 0 : 403, checks};
  } catch { return fail(503); }
}

export async function verifyRecaptcha(request: Request, env: Env, token: unknown, action: string): Promise<number> {
  if (env.RECAPTCHA_ENABLED !== 'true') return 0;
  return (await checkRecaptcha(request, env, token, action)).status;
}
