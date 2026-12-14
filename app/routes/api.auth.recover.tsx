import type {Route} from './+types/api.auth.recover';
import {handle, json, readJson} from '~/lib/http.server';
import {isAllowedOrigin, numericCustomerId, signToken} from '~/lib/auth.server';
import {findCustomerByEmail} from '~/lib/admin.server';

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

async function sendResendEmail(env: Env, to: string, resetUrl: string) {
  const from = env.RESEND_FROM_EMAIL ?? `Peter Hannoush Jewelers <onboarding@resend.dev>`;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
    },
    body: JSON.stringify({
      from,
      to: [to],
      subject: 'Reset your Peter Hannoush account password',
      html: `<p>Click the link below to set a new password for your Peter Hannoush account. This link expires in 1 hour.</p><p><a href="${resetUrl}">${resetUrl}</a></p>`,
    }),
  });
  return res.ok ? null : 'Could not send reset email. Please try again.';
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
      const canResend = Boolean(env.RESEND_API_KEY && base && found?.customer);
      const token = canResend
        ? await signToken(env, {id: numericCustomerId(found!.customer!.id), email}, 3600)
        : '';
      const resendErr = canResend ? await sendResendEmail(env, email, `${base}?token=${encodeURIComponent(token)}`) : null;
      const storefrontRes =
        valid && !env.RESEND_API_KEY
          ? await context.storefront.mutate(STOREFRONT_RECOVER, {variables: {email}}).catch(() => null)
          : null;
      const sfErr = storefrontRes?.customerRecover?.customerUserErrors?.[0]?.message ?? null;
      const error = !valid
        ? 'Please enter a valid email address.'
        : env.RESEND_API_KEY
          ? resendErr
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
