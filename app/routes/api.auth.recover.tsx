import type {Route} from './+types/api.auth.recover';
import {handle, json, readJson} from '~/lib/http.server';
import {isAllowedOrigin, numericCustomerId, passwordFingerprint, signToken} from '~/lib/auth.server';
import {isRateLimited} from '~/lib/rate-limit.server';
import {findCustomerByEmail} from '~/lib/admin.server';
import {trackEvent} from '~/lib/klaviyo.server';

const STOREFRONT_RECOVER = `#graphql
  mutation StorefrontCustomerRecover($email: String!) {
    customerRecover(email: $email) {
      customerUserErrors { code message }
    }
  }
` as const;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function safeRedirectBase(raw: unknown, env: Env) {
  const str = typeof raw === 'string' ? raw.trim() : '';
  try {
    const parsed = new URL(str);
    if (isAllowedOrigin(parsed.origin, env)) return parsed.origin + parsed.pathname;
    // Requests from a page whose origin is not allowed (theme previews, a new domain) used to send nothing
    // while still answering "ok". Send the link to the same path on the main allowed origin instead.
    const main = (env.ALLOWED_ORIGINS ?? '').split(',').map((o) => o.trim()).find((o) => o && o !== '*');
    if (main) {
      console.warn('[recover] redirect origin not allowed, using main origin', parsed.origin, '->', main);
      return main.replace(/\/$/, '') + parsed.pathname;
    }
    console.warn('[recover] redirect origin not allowed and ALLOWED_ORIGINS has no fallback', parsed.origin);
    return '';
  } catch {
    return '';
  }
}

// Klaviyo flow 'Password Reset Requested' sends the email; use {{ event.reset_url }} for the link.
async function sendResetEvent(env: Env, email: string, firstName: string | null | undefined, resetUrl: string) {
  const ok = await trackEvent(env, 'Password Reset Requested', {email, firstName}, {reset_url: resetUrl, expires_in_minutes: 60}).catch((e) => {
    console.error('[recover] Klaviyo request failed', e instanceof Error ? e.message : e);
    return false;
  });
  if (!ok) console.error('[recover] Klaviyo rejected the Password Reset Requested event');
  return ok ? null : 'Could not send reset email. Please try again.';
}

export function loader({request, context}: Route.LoaderArgs) {
  return handle(request, context.env, {});
}

export function action({request, context}: Route.ActionArgs) {
  const {env} = context;
  return handle(request, env, {
    POST: async () => {
      if (await isRateLimited(request, 'recover', 5, 600)) {
        return json(request, env, {error: 'Too many requests. Please wait a few minutes and try again.'}, 429);
      }
      const body = await readJson<{email?: unknown; redirectUrl?: unknown}>(request);
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const valid = EMAIL_RE.test(email);
      const found = valid ? await findCustomerByEmail(env, email) : null;
      const base = safeRedirectBase(body.redirectUrl, env);
      const canSend = Boolean(env.KLAVIYO_PRIVATE_KEY && base && found?.customer);
      // Why nothing was sent, for the server logs only. The response stays the same so it never reveals whether an account exists.
      if (valid && !canSend) {
        console.warn('[recover] no reset email sent:', !env.KLAVIYO_PRIVATE_KEY ? 'KLAVIYO_PRIVATE_KEY not set' : !base ? 'no usable reset page URL' : 'no customer with that email');
      }
      const token = canSend
        ? await signToken(
            env,
            {
              id: numericCustomerId(found!.customer!.id),
              email,
              purpose: 'reset',
              pv: await passwordFingerprint(env, found!.customer!.passwordHash?.value),
            },
            3600,
          )
        : '';
      const sendErr = canSend
        ? await sendResetEvent(env, email, found!.customer!.firstName, `${base}?token=${encodeURIComponent(token)}`)
        : null;
      const storefrontRes =
        valid && !env.KLAVIYO_PRIVATE_KEY
          ? await context.storefront.mutate(STOREFRONT_RECOVER, {variables: {email}}).catch(() => null)
          : null;
      const sfErr = storefrontRes?.customerRecover?.customerUserErrors?.[0]?.message ?? null;
      const error = !valid
        ? 'Please enter a valid email address.'
        : env.KLAVIYO_PRIVATE_KEY
          ? sendErr
          : sfErr
            ? 'Password reset email is not configured on this server. Please contact concierge@peterhannoush.com.'
            : null;
      return error
        ? json(request, env, {error}, !valid ? 400 : 502)
        : json(request, env, {
            ok: true,
            message: 'If an account matches that email, we have sent a link to reset your password.',
            // Temporary troubleshooting: set RECOVER_DEBUG=true in the Hydrogen env to see what happened.
            // Remove it afterwards, because it reveals whether an account exists.
            ...(env.RECOVER_DEBUG === 'true'
              ? {
                  debug: {
                    klaviyoKeySet: Boolean(env.KLAVIYO_PRIVATE_KEY),
                    customerFound: Boolean(found?.customer),
                    resetPageBase: base || null,
                    klaviyoEventAccepted: canSend ? !sendErr : null,
                    usedStorefrontFallback: Boolean(storefrontRes),
                  },
                }
              : {}),
          });
    },
  });
}
