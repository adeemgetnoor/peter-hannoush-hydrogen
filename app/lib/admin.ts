const API_VERSION = '2026-10';

type AdminResult<T> = {data?: T; errors?: Array<{message: string}>};

// Dev Dashboard apps have no fixed token: get one with the client credentials grant
// (SHOPIFY_CLIENT_ID / SHOPIFY_CLIENT_SECRET) and reuse it until shortly before it expires.
// A fixed SHOPIFY_ADMIN_API_TOKEN still wins if one is set.
let cached: {token: string; until: number} | null = null;

async function adminToken(env: Env) {
  if (env.SHOPIFY_ADMIN_API_TOKEN) return env.SHOPIFY_ADMIN_API_TOKEN;
  if (cached && cached.until > Date.now()) return cached.token;
  const res = await fetch(`https://${env.PUBLIC_STORE_DOMAIN}/admin/oauth/access_token`, {
    method: 'POST',
    headers: {'Content-Type': 'application/x-www-form-urlencoded'},
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: env.SHOPIFY_CLIENT_ID ?? '',
      client_secret: env.SHOPIFY_CLIENT_SECRET ?? '',
    }),
  });
  const body = (await res.json().catch(() => ({}))) as {access_token?: string; expires_in?: number};
  if (!body.access_token) return '';
  cached = {token: body.access_token, until: Date.now() + Math.max(60, (body.expires_in ?? 3600) - 300) * 1000};
  return cached.token;
}

export async function adminQuery<T>(env: Env, query: string, variables: Record<string, unknown>) {
  const res = await fetch(`https://${env.PUBLIC_STORE_DOMAIN}/admin/api/${API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Access-Token': await adminToken(env),
    },
    body: JSON.stringify({query, variables}),
  });
  const body = (await res.json().catch(() => ({}))) as AdminResult<T>;
  const error = body.errors?.[0]?.message ?? (res.ok ? null : `Admin API ${res.status}`);
  return {data: body.data, error};
}

const METAFIELDS_QUERY = `
  query CustomerMetafields($id: ID!) {
    customer(id: $id) {
      savedPieces: metafield(namespace: "custom", key: "saved_pieces") { value }
      sizes: metafield(namespace: "custom", key: "sizes") { value }
      dates: metafield(namespace: "custom", key: "dates") { value }
    }
  }
`;

const METAFIELDS_SET = `
  mutation CustomerMetafieldsSet($metafields: [MetafieldsSetInput!]!) {
    metafieldsSet(metafields: $metafields) {
      userErrors { field message }
    }
  }
`;

type Value = {value: string} | null;
export type CustomerFields = {savedPieces: Value; sizes: Value; dates: Value};

export async function getCustomerFields(env: Env, customerId: string) {
  const {data, error} = await adminQuery<{customer: CustomerFields | null}>(env, METAFIELDS_QUERY, {id: customerId});
  return {fields: data?.customer ?? null, error: error ?? (data?.customer ? null : 'Customer not found')};
}

export type FieldInput = {key: 'saved_pieces' | 'sizes' | 'dates'; type: string; value: string};

export async function setCustomerFields(env: Env, customerId: string, fields: FieldInput[]) {
  const {data, error} = await adminQuery<{metafieldsSet: {userErrors: Array<{message: string}>}}>(env, METAFIELDS_SET, {
    metafields: fields.map((f) => ({ownerId: customerId, namespace: 'custom', ...f})),
  });
  return error ?? data?.metafieldsSet.userErrors[0]?.message ?? null;
}

const PROFILE_QUERY = `
  query CustomerProfile($id: ID!) {
    customer(id: $id) {
      firstName lastName numberOfOrders createdAt
      defaultEmailAddress { emailAddress marketingState }
      defaultPhoneNumber { phoneNumber }
      defaultAddress { firstName lastName address1 address2 city provinceCode zip country }
      orders(first: 20, sortKey: CREATED_AT, reverse: true) {
        nodes {
          id name createdAt displayFulfillmentStatus statusPageUrl
          shippingLine { title }
          fulfillments(first: 3) { createdAt displayStatus deliveredAt estimatedDeliveryAt inTransitAt trackingInfo(first: 1) { number url company } }
          totalPriceSet { shopMoney { amount currencyCode } }
          lineItems(first: 3) { nodes { title variantTitle image { url(transform: {maxWidth: 200}) } product { onlineStoreUrl } } }
        }
      }
      sizes: metafield(namespace: "custom", key: "sizes") { value }
      dates: metafield(namespace: "custom", key: "dates") { value }
      homeStore: metafield(namespace: "custom", key: "home_store") { value }
    }
  }
`;

export async function getCustomerProfile(env: Env, customerId: string) {
  const {data, error} = await adminQuery<{customer: Record<string, unknown> | null}>(env, PROFILE_QUERY, {id: customerId});
  return {customer: data?.customer ?? null, error: error ?? (data?.customer ? null : 'Customer not found')};
}
