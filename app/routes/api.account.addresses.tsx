import type {Route} from './+types/api.account.addresses';
import {handle, json, readJson} from '~/lib/http.server';
import {verifyCustomer} from '~/lib/auth.server';
import {
  createCustomerAddress,
  deleteCustomerAddress,
  getFullCustomer,
  setDefaultCustomerAddress,
  updateCustomerAddress,
  type AddressInput,
} from '~/lib/admin.server';

const COUNTRY_CODES: Record<string, string> = {
  'united states': 'US',
  'united states of america': 'US',
  usa: 'US',
  us: 'US',
  canada: 'CA',
  ca: 'CA',
  'united kingdom': 'GB',
  uk: 'GB',
  gb: 'GB',
  australia: 'AU',
  au: 'AU',
};

function sanitizeAddress(raw: Record<string, unknown> | undefined): AddressInput {
  const str = (k: string) => (typeof raw?.[k] === 'string' ? (raw[k] as string).trim() : '');
  const rawCountry = str('countryCode') || str('country');
  const mappedCountry = COUNTRY_CODES[rawCountry.toLowerCase()] ?? (/^[a-z]{2}$/i.test(rawCountry) ? rawCountry.toUpperCase() : '');
  const provinceCode = str('provinceCode') || str('province');
  return {
    ...(str('firstName') ? {firstName: str('firstName')} : {}),
    ...(str('lastName') ? {lastName: str('lastName')} : {}),
    ...(str('company') ? {company: str('company')} : {}),
    ...(str('address1') ? {address1: str('address1')} : {}),
    ...(str('address2') ? {address2: str('address2')} : {}),
    ...(str('city') ? {city: str('city')} : {}),
    ...(provinceCode ? {provinceCode} : {}),
    ...(mappedCountry ? {countryCode: mappedCountry} : {}),
    ...(str('zip') ? {zip: str('zip')} : {}),
    ...(str('phone') ? {phone: str('phone')} : {}),
  };
}

async function withCustomer(request: Request, env: Env, run: (id: string) => Promise<Response>) {
  const id = await verifyCustomer(request, env);
  return id ? run(id) : json(request, env, {error: 'Unauthorized'}, 401);
}

async function respondAddresses(request: Request, env: Env, id: string, error: string | null, status = 200) {
  const full = error ? null : await getFullCustomer(env, id);
  const err = error ?? full?.error ?? null;
  return err
    ? json(request, env, {error: err}, status >= 400 ? status : 502)
    : json(request, env, {
        ok: true,
        addresses: full?.customer?.addresses ?? [],
        defaultAddress: full?.customer?.defaultAddress ?? null,
      });
}

export function loader({request, context}: Route.LoaderArgs) {
  return handle(request, context.env, {});
}

type Body = {
  addressId?: unknown;
  address?: Record<string, unknown>;
  setAsDefault?: unknown;
};

export function action({request, context}: Route.ActionArgs) {
  const {env} = context;
  return handle(request, env, {
    POST: () =>
      withCustomer(request, env, async (id) => {
        const body = await readJson<Body>(request);
        const address = sanitizeAddress(body.address);
        const invalid = !address.address1 || !address.city || !address.countryCode;
        const created = invalid
          ? {error: 'Address, city, and country are required.'}
          : await createCustomerAddress(env, id, address, Boolean(body.setAsDefault));
        return respondAddresses(request, env, id, created.error, invalid ? 400 : 200);
      }),
    PUT: () =>
      withCustomer(request, env, async (id) => {
        const body = await readJson<Body>(request);
        const addressId = typeof body.addressId === 'string' ? body.addressId.trim() : '';
        const setAsDefault = Boolean(body.setAsDefault);
        const hasAddress = Boolean(body.address && Object.keys(body.address).length);
        const err = !addressId
          ? 'Missing addressId.'
          : hasAddress
            ? await updateCustomerAddress(env, id, addressId, sanitizeAddress(body.address), setAsDefault)
            : setAsDefault
              ? await setDefaultCustomerAddress(env, id, addressId)
              : 'Nothing to update.';
        return respondAddresses(request, env, id, err, !addressId || (!hasAddress && !setAsDefault) ? 400 : 200);
      }),
    DELETE: () =>
      withCustomer(request, env, async (id) => {
        const body = await readJson<Body>(request);
        const qId = new URL(request.url).searchParams.get('id') ?? '';
        const addressId = (typeof body.addressId === 'string' ? body.addressId : qId).trim();
        const err = addressId ? await deleteCustomerAddress(env, id, addressId) : 'Missing addressId.';
        return respondAddresses(request, env, id, err, addressId ? 200 : 400);
      }),
  });
}
