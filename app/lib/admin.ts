const API_VERSION = '2026-10';

type AdminResult<T> = {data?: T; errors?: Array<{message: string}>};

export async function adminQuery<T>(env: Env, query: string, variables: Record<string, unknown>) {
  const res = await fetch(`https://${env.PUBLIC_STORE_DOMAIN}/admin/api/${API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Access-Token': env.SHOPIFY_ADMIN_API_TOKEN,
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
      firstName lastName numberOfOrders
      defaultEmailAddress { emailAddress marketingState }
      defaultPhoneNumber { phoneNumber }
      defaultAddress { firstName lastName address1 address2 city provinceCode zip country }
      orders(first: 20, sortKey: CREATED_AT, reverse: true) {
        nodes {
          id name createdAt displayFulfillmentStatus statusPageUrl
          totalPriceSet { shopMoney { amount currencyCode } }
          lineItems(first: 3) { nodes { title variantTitle image { url(transform: {maxWidth: 200}) } } }
        }
      }
      sizes: metafield(namespace: "custom", key: "sizes") { value }
      dates: metafield(namespace: "custom", key: "dates") { value }
    }
  }
`;

export async function getCustomerProfile(env: Env, customerId: string) {
  const {data, error} = await adminQuery<{customer: Record<string, unknown> | null}>(env, PROFILE_QUERY, {id: customerId});
  return {customer: data?.customer ?? null, error: error ?? (data?.customer ? null : 'Customer not found')};
}
