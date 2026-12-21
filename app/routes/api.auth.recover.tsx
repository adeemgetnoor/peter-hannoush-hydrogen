import type {Route} from './+types/api.auth.recover';
import {handle, json, readJson} from '~/lib/http.server';
import {isAllowedOrigin, numericCustomerId, signToken} from '~/lib/auth.server';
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
    return isAllowedOrigin(parsed.origin, env) ? parsed.origin + parsed.pathname : '';
  } catch {
    return '';
  }
}

// Klaviyo flow 'Password Reset Requested' sends the email; use {{ event.reset_url }} for the link.
async function sendResetEvent(env: Env, email: string, firstName: string | null | undefined, resetUrl: string) {
  const ok = await trackEvent(env, 'Password Reset Requested', {email, firstName}, {reset_url: resetUrl, expires_in_minutes: 60}).catch(() => false);
  return ok ? null : 'Could not send reset email. Please try again.';
}

export function loader({request, context}: Route.LoaderArgs) {
  return handle(request, context.env, {});
}

export function action({request, context}: Route.ActionArgs) {
  const {env} = context;
  return handle(request, env, {
    POST: async () => {
      const body = await readJson<{email?: unknown; redirectUrl?: unknown}>(request);
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const valid = EMAIL_RE.test(email);
      const found = valid ? await findCustomerByEmail(env, email) : null;
      const base = safeRedirectBase(body.redirectUrl, env);
      const canSend = Boolean(env.KLAVIYO_PRIVATE_KEY && base && found?.customer);
      const token = canSend
        ? await signToken(env, {id: numericCustomerId(found!.customer!.id), email}, 3600)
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
          });
    },
  });
}
