import type {Route} from './+types/api.auth.register';
import {handle, json, readJson} from '~/lib/http.server';
import {MIN_PASSWORD_LENGTH, hashPassword, signCustomer} from '~/lib/auth.server';
import {isRateLimited} from '~/lib/rate-limit.server';
import {createCustomerRecord, findCustomerByEmail} from '~/lib/admin.server';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function loader({request, context}: Route.LoaderArgs) {
  return handle(request, context.env, {});
}

export function action({request, context}: Route.ActionArgs) {
  const {env} = context;
  return handle(request, env, {
    POST: async () => {
      if (await isRateLimited(request, 'register', 10, 600)) {
        return json(request, env, {error: 'Too many requests. Please wait a few minutes and try again.'}, 429);
      }
      const body = await readJson<{
        firstName?: unknown;
        lastName?: unknown;
        email?: unknown;
        password?: unknown;
        acceptsMarketing?: unknown;
      }>(request);
      const firstName = typeof body.firstName === 'string' ? body.firstName.trim() : '';
      const lastName = typeof body.lastName === 'string' ? body.lastName.trim() : '';
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      const validationError =
        !firstName || !lastName
          ? 'First and last name are required.'
          : !EMAIL_RE.test(email)
            ? 'Please enter a valid email address.'
            : password.length < MIN_PASSWORD_LENGTH
              ? `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`
              : null;

      const existing = validationError ? null : await findCustomerByEmail(env, email);
      const existsErr = existing?.customer
        ? 'An account with this email already exists. Please sign in.'
        : null;
      const passwordHash = validationError || existing?.error || existsErr ? '' : await hashPassword(password);
      const created = passwordHash
        ? await createCustomerRecord(env, {
            firstName,
            lastName,
            email,
            acceptsMarketing: Boolean(body.acceptsMarketing),
            passwordHash,
          })
        : null;

      const error = validationError ?? existing?.error ?? existsErr ?? created?.error ?? null;
      const status = validationError ? 400 : existsErr ? 409 : existing?.error || created?.error ? 502 : 201;
      const auth =
        !error && created?.customer
          ? await signCustomer(env, {
              id: created.customer.id,
              first: created.customer.firstName ?? firstName,
              last: created.customer.lastName ?? lastName,
              email: created.customer.defaultEmailAddress?.emailAddress ?? email,
            })
          : null;

      return error
        ? json(request, env, {error}, status)
        : json(request, env, {ok: true, auth}, 201);
    },
  });
}
