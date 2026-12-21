import type {Route} from './+types/api.account';
import {handle, json, readJson} from '~/lib/http.server';
import {
  MIN_PASSWORD_LENGTH,
  hashPassword,
  revokeSessionsField,
  signCustomer,
  verifyCustomer,
  verifyPassword,
} from '~/lib/auth.server';
import {
  adminQuery,
  getCustomerFields,
  getFullCustomer,
  setCustomerFields,
  updateCustomerProfile,
  type FieldInput,
} from '~/lib/admin.server';

const MAX_LENGTH = 2000;
const TEXT_KEYS = ['sizes', 'dates'] as const;

const PASSWORD_HASH_QUERY = `
  query CustomerPasswordHash($id: ID!) {
    customer(id: $id) {
      passwordHash: metafield(namespace: "ph_auth", key: "password_hash") { value }
    }
  }
`;

async function withCustomer(request: Request, env: Env, run: (id: string) => Promise<Response>) {
  const id = await verifyCustomer(request, env);
  return id ? run(id) : json(request, env, {error: 'Unauthorized'}, 401);
}

export function loader({request, context}: Route.LoaderArgs) {
  const {env} = context;
  const full = new URL(request.url).searchParams.get('full') === '1';
  return handle(request, env, {
    GET: () =>
      withCustomer(request, env, async (id) => {
        const result = full ? await getFullCustomer(env, id) : await getCustomerFields(env, id);
        return result.error
          ? json(request, env, {error: result.error}, 502)
          : full
            ? json(request, env, {customer: (result as {customer: unknown}).customer})
            : json(request, env, {
                sizes: (result as {fields: {sizes?: {value: string} | null} | null}).fields?.sizes?.value ?? '',
                dates: (result as {fields: {dates?: {value: string} | null} | null}).fields?.dates?.value ?? '',
              });
      }),
  });
}

type AccountBody = {
  sizes?: unknown;
  dates?: unknown;
  homeStore?: unknown;
  firstName?: unknown;
  lastName?: unknown;
  phone?: unknown;
  acceptsMarketing?: unknown;
  currentPassword?: unknown;
  password?: unknown;
};

async function resolvePasswordField(env: Env, id: string, body: Partial<AccountBody>) {
  const next = typeof body.password === 'string' ? body.password : '';
  const hasNext = next.length > 0;
  const tooShort = hasNext && next.length < MIN_PASSWORD_LENGTH;
  const existing = hasNext && !tooShort
    ? await adminQuery<{customer: {passwordHash: {value: string} | null} | null}>(env, PASSWORD_HASH_QUERY, {id})
    : null;
  const storedHash = existing?.data?.customer?.passwordHash?.value ?? '';
  const currentOk = !storedHash || (typeof body.currentPassword === 'string' && (await verifyPassword(body.currentPassword, storedHash)));
  const field: FieldInput[] =
    hasNext && !tooShort && currentOk
      ? [
          {namespace: 'ph_auth', key: 'password_hash', type: 'single_line_text_field', value: await hashPassword(next)},
          revokeSessionsField(),
        ]
      : [];
  const error = tooShort
    ? `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`
    : hasNext && !currentOk
      ? 'Current password is incorrect.'
      : null;
  return {field, error};
}

export function action({request, context}: Route.ActionArgs) {
  const {env} = context;
  return handle(request, env, {
    PUT: () =>
      withCustomer(request, env, async (id) => {
        const body = await readJson<AccountBody>(request);
        const textUpdates: FieldInput[] = TEXT_KEYS.filter((k) => typeof body[k] === 'string').map((k) => ({
          namespace: 'custom',
          key: k,
          type: 'multi_line_text_field',
          value: String(body[k]).slice(0, MAX_LENGTH),
        }));
        const homeUpdates: FieldInput[] =
          typeof body.homeStore === 'string'
            ? [{namespace: 'custom', key: 'home_store', type: 'single_line_text_field', value: body.homeStore.trim().slice(0, 120)}]
            : [];
        const passwordCheck = await resolvePasswordField(env, id, body);
        const fieldUpdates = [...textUpdates, ...homeUpdates, ...passwordCheck.field];
        const hasProfileUpdate =
          typeof body.firstName === 'string' ||
          typeof body.lastName === 'string' ||
          typeof body.phone === 'string' ||
          typeof body.acceptsMarketing === 'boolean';
        const nothing = !passwordCheck.error && !fieldUpdates.length && !hasProfileUpdate;

        const profileErr =
          passwordCheck.error || nothing || !hasProfileUpdate
            ? null
            : await updateCustomerProfile(env, id, {
                firstName: typeof body.firstName === 'string' ? body.firstName : undefined,
                lastName: typeof body.lastName === 'string' ? body.lastName : undefined,
                phone: typeof body.phone === 'string' ? body.phone : undefined,
                acceptsMarketing: typeof body.acceptsMarketing === 'boolean' ? body.acceptsMarketing : undefined,
              });
        const fieldsErr =
          passwordCheck.error || nothing || profileErr || !fieldUpdates.length
            ? null
            : await setCustomerFields(env, id, fieldUpdates);
        const error =
          passwordCheck.error ??
          (nothing ? 'Nothing to update.' : null) ??
          profileErr ??
          fieldsErr;
        const full = error ? null : await getFullCustomer(env, id);
        // A password change revokes every earlier sign-in token, this one included: hand back a fresh one.
        const fullCustomer = full?.customer as
          | {firstName?: string; lastName?: string; defaultEmailAddress?: {emailAddress?: string}}
          | null
          | undefined;
        const auth =
          !error && passwordCheck.field.length
            ? await signCustomer(env, {
                id,
                first: fullCustomer?.firstName ?? '',
                last: fullCustomer?.lastName ?? '',
                email: fullCustomer?.defaultEmailAddress?.emailAddress ?? '',
              })
            : null;
        return error
          ? json(request, env, {error}, passwordCheck.error || nothing ? 400 : 502)
          : json(request, env, {
              ok: true,
              customer: full?.customer ?? null,
              ...(auth ? {auth} : {}),
              ...Object.fromEntries(textUpdates.map((u) => [u.key, u.value])),
            });
      }),
  });
}
