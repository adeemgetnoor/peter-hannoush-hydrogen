const API_VERSION = '2026-10';

type AdminResult<T> = {data?: T; errors?: Array<{message: string}> | string};
type AdminTokenResponse = {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
};

const adminTokenCache = new Map<string, {token: string; expiresAt: number}>();
const adminTokenRequests = new Map<string, Promise<string>>();

async function getAdminAccessToken(env: Env, storeDomain: string) {
  const clientId = env.SHOPIFY_CLIENT_ID?.trim();
  const clientSecret = env.SHOPIFY_CLIENT_SECRET?.trim();

  if (clientId || clientSecret) {
    if (!clientId || !clientSecret) {
      const missing = [
        !clientId && 'SHOPIFY_CLIENT_ID',
        !clientSecret && 'SHOPIFY_CLIENT_SECRET',
      ].filter(Boolean);
      throw new Error(`Shopify Admin API is not configured: ${missing.join(', ')}.`);
    }

    const cacheKey = `${storeDomain}:${clientId}`;
    const cached = adminTokenCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now() + 5 * 60 * 1000) return cached.token;

    let tokenRequest = adminTokenRequests.get(cacheKey);
    if (!tokenRequest) {
      tokenRequest = (async () => {
        const response = await fetch(`https://${storeDomain}/admin/oauth/access_token`, {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({
            client_id: clientId,
            client_secret: clientSecret,
            grant_type: 'client_credentials',
          }),
        });
        const body = (await response.json().catch(() => ({}))) as AdminTokenResponse;
        if (!response.ok || !body.access_token) {
          throw new Error(
            body.error_description ?? body.error ?? `Shopify token request failed (${response.status}).`,
          );
        }

        const expiresIn = Number(body.expires_in);
        if (!Number.isFinite(expiresIn) || expiresIn <= 0) {
          throw new Error('Shopify token response did not include a valid expiration.');
        }

        adminTokenCache.set(cacheKey, {
          token: body.access_token,
          expiresAt: Date.now() + expiresIn * 1000,
        });
        return body.access_token;
      })();
      adminTokenRequests.set(cacheKey, tokenRequest);
    }

    try {
      return await tokenRequest;
    } finally {
      if (adminTokenRequests.get(cacheKey) === tokenRequest) adminTokenRequests.delete(cacheKey);
    }
  }

  const legacyToken = env.SHOPIFY_ADMIN_API_TOKEN?.trim();
  if (legacyToken) return legacyToken;
  throw new Error('Shopify Admin API is not configured: set SHOPIFY_CLIENT_ID and SHOPIFY_CLIENT_SECRET.');
}

export async function adminQuery<T>(env: Env, query: string, variables: Record<string, unknown>) {
  const storeDomain = env.PUBLIC_STORE_DOMAIN?.trim();
  if (!storeDomain) return {data: undefined, error: 'Shopify Admin API is not configured: PUBLIC_STORE_DOMAIN.'};

  let accessToken: string;
  try {
    accessToken = await getAdminAccessToken(env, storeDomain);
  } catch (error) {
    return {
      data: undefined,
      error: error instanceof Error ? error.message : 'Could not obtain a Shopify Admin API access token.',
    };
  }

  const res = await fetch(`https://${storeDomain}/admin/api/${API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Access-Token': accessToken,
    },
    body: JSON.stringify({query, variables}),
  });
  const body = (await res.json().catch(() => ({}))) as AdminResult<T>;
  const error =
    (typeof body.errors === 'string' ? body.errors : body.errors?.[0]?.message) ??
    (res.ok ? null : `Admin API ${res.status}`);
  return {data: body.data, error};
}

const METAFIELDS_QUERY = `
  query CustomerMetafields($id: ID!) {
    customer(id: $id) {
      savedPieces: metafield(namespace: "custom", key: "saved_pieces") { value }
      sizes: metafield(namespace: "custom", key: "sizes") { value }
      dates: metafield(namespace: "custom", key: "dates") { value }
      homeStore: metafield(namespace: "custom", key: "home_store") { value }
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

const CUSTOMER_BY_EMAIL_QUERY = `
  query CustomerByEmail($query: String!) {
    customers(first: 5, query: $query) {
      nodes {
        id
        firstName
        lastName
        defaultEmailAddress { emailAddress marketingState }
        passwordHash: metafield(namespace: "ph_auth", key: "password_hash") { value }
        failedLogins: metafield(namespace: "ph_auth", key: "failed_logins") { value }
      }
    }
  }
`;

const CUSTOMER_CREATE = `
  mutation CustomerCreate($input: CustomerInput!) {
    customerCreate(input: $input) {
      customer {
        id
        firstName
        lastName
        defaultEmailAddress { emailAddress marketingState }
      }
      userErrors { field message }
    }
  }
`;

const CUSTOMER_UPDATE = `
  mutation CustomerUpdate($input: CustomerInput!) {
    customerUpdate(input: $input) {
      customer {
        id
        firstName
        lastName
      }
      userErrors { field message }
    }
  }
`;

const MARKETING_UPDATE = `
  mutation CustomerEmailMarketingConsentUpdate($input: CustomerEmailMarketingConsentUpdateInput!) {
    customerEmailMarketingConsentUpdate(input: $input) {
      customer { id }
      userErrors { field message }
    }
  }
`;

const ADDRESS_CREATE = `
  mutation CustomerAddressCreate($customerId: ID!, $address: MailingAddressInput!, $setAsDefault: Boolean) {
    customerAddressCreate(customerId: $customerId, address: $address, setAsDefault: $setAsDefault) {
      address { id }
      userErrors { field message }
    }
  }
`;

const ADDRESS_UPDATE = `
  mutation CustomerAddressUpdate($customerId: ID!, $addressId: ID!, $address: MailingAddressInput!, $setAsDefault: Boolean) {
    customerAddressUpdate(customerId: $customerId, addressId: $addressId, address: $address, setAsDefault: $setAsDefault) {
      address { id }
      userErrors { field message }
    }
  }
`;

const ADDRESS_DELETE = `
  mutation CustomerAddressDelete($customerId: ID!, $addressId: ID!) {
    customerAddressDelete(customerId: $customerId, addressId: $addressId) {
      deletedAddressId
      userErrors { field message }
    }
  }
`;

const ADDRESS_DEFAULT = `
  mutation CustomerUpdateDefaultAddress($customerId: ID!, $addressId: ID!) {
    customerUpdateDefaultAddress(customerId: $customerId, addressId: $addressId) {
      customer { id }
      userErrors { field message }
    }
  }
`;

const FULL_CUSTOMER_QUERY = `
  query FullCustomer($id: ID!) {
    customer(id: $id) {
      id
      firstName
      lastName
      createdAt
      numberOfOrders
      defaultEmailAddress { emailAddress marketingState }
      defaultPhoneNumber { phoneNumber }
      defaultAddress {
        id
        firstName
        lastName
        company
        address1
        address2
        city
        province
        provinceCode
        country
        countryCodeV2
        zip
        phone
      }
      addressesV2(first: 20) {
        nodes {
          id
          firstName
          lastName
          company
          address1
          address2
          city
          province
          provinceCode
          country
          countryCodeV2
          zip
          phone
        }
      }
      homeStore: metafield(namespace: "custom", key: "home_store") { value }
      sizes: metafield(namespace: "custom", key: "sizes") { value }
      dates: metafield(namespace: "custom", key: "dates") { value }
      passwordHash: metafield(namespace: "ph_auth", key: "password_hash") { value }
      orders(first: 20, sortKey: CREATED_AT, reverse: true) {
        nodes {
          id
          name
          createdAt
          cancelledAt
          cancelReason
          displayFulfillmentStatus
          displayFinancialStatus
          statusPageUrl
          totalPriceSet { shopMoney { amount currencyCode } }
          subtotalPriceSet { shopMoney { amount currencyCode } }
          totalShippingPriceSet { shopMoney { amount currencyCode } }
          totalTaxSet { shopMoney { amount currencyCode } }
          shippingLines(first: 1) { nodes { title } }
          shippingAddress {
            firstName
            lastName
            address1
            address2
            city
            provinceCode
            zip
            country
          }
          billingAddress {
            firstName
            lastName
            address1
            address2
            city
            provinceCode
            zip
            country
          }
          fulfillments {
            displayStatus
            deliveredAt
            createdAt
            estimatedDeliveryAt
            inTransitAt
            trackingInfo { url company number }
          }
          lineItems(first: 20) {
            nodes {
              title
              variantTitle
              quantity
              originalTotalSet { shopMoney { amount currencyCode } }
              image { url altText }
              product { onlineStoreUrl handle }
            }
          }
        }
      }
    }
  }
`;

type Value = {value: string} | null;
export type CustomerFields = {savedPieces: Value; sizes: Value; dates: Value; homeStore?: Value};
export type CustomerAuthRecord = {
  id: string;
  firstName: string | null;
  lastName: string | null;
  defaultEmailAddress: {emailAddress: string; marketingState: string} | null;
  passwordHash: Value;
  failedLogins?: Value;
};

export type AddressInput = {
  firstName?: string;
  lastName?: string;
  company?: string;
  address1?: string;
  address2?: string;
  city?: string;
  provinceCode?: string;
  countryCode?: string;
  zip?: string;
  phone?: string;
};

export async function getCustomerFields(env: Env, customerId: string) {
  const {data, error} = await adminQuery<{customer: CustomerFields | null}>(env, METAFIELDS_QUERY, {id: customerId});
  return {fields: data?.customer ?? null, error: error ?? (data?.customer ? null : 'Customer not found')};
}

export type FieldInput = {namespace?: string; key: string; type: string; value: string};

export async function setCustomerFields(env: Env, customerId: string, fields: FieldInput[]) {
  const {data, error} = await adminQuery<{metafieldsSet: {userErrors: Array<{message: string}>}}>(env, METAFIELDS_SET, {
    metafields: fields.map((f) => ({ownerId: customerId, namespace: f.namespace ?? 'custom', key: f.key, type: f.type, value: f.value})),
  });
  return error ?? data?.metafieldsSet.userErrors[0]?.message ?? null;
}

export async function findCustomerByEmail(env: Env, email: string) {
  const normalized = email.trim().toLowerCase();
  const {data, error} = await adminQuery<{customers: {nodes: CustomerAuthRecord[]}}>(env, CUSTOMER_BY_EMAIL_QUERY, {
    query: `email:${normalized}`,
  });
  const customer = data?.customers.nodes.find(
    (c) => (c.defaultEmailAddress?.emailAddress ?? '').toLowerCase() === normalized,
  ) ?? null;
  return {customer, error};
}

export async function createCustomerRecord(
  env: Env,
  input: {firstName: string; lastName: string; email: string; acceptsMarketing?: boolean; passwordHash?: string},
) {
  const payload = {
    firstName: input.firstName.trim(),
    lastName: input.lastName.trim(),
    email: input.email.trim().toLowerCase(),
    ...(input.acceptsMarketing
      ? {
          emailMarketingConsent: {
            marketingState: 'SUBSCRIBED',
            marketingOptInLevel: 'SINGLE_OPT_IN',
            consentUpdatedAt: new Date().toISOString(),
          },
        }
      : {}),
    ...(input.passwordHash
      ? {
          metafields: [
            {
              namespace: 'ph_auth',
              key: 'password_hash',
              type: 'single_line_text_field',
              value: input.passwordHash,
            },
          ],
        }
      : {}),
  };
  const {data, error} = await adminQuery<{
    customerCreate: {customer: CustomerAuthRecord | null; userErrors: Array<{message: string}>};
  }>(env, CUSTOMER_CREATE, {input: payload});
  const err = error ?? data?.customerCreate.userErrors[0]?.message ?? null;
  return {customer: data?.customerCreate.customer ?? null, error: err};
}

export async function updateCustomerProfile(
  env: Env,
  customerId: string,
  input: {firstName?: string; lastName?: string; phone?: string; acceptsMarketing?: boolean},
) {
  const profilePayload = {
    id: customerId,
    ...(typeof input.firstName === 'string' ? {firstName: input.firstName.trim()} : {}),
    ...(typeof input.lastName === 'string' ? {lastName: input.lastName.trim()} : {}),
    ...(typeof input.phone === 'string' ? {phone: input.phone.trim() || null} : {}),
  };
  const hasProfileFields = Object.keys(profilePayload).length > 1;
  const profileResult = hasProfileFields
    ? await adminQuery<{customerUpdate: {userErrors: Array<{message: string}>}}>(env, CUSTOMER_UPDATE, {
        input: profilePayload,
      })
    : {data: undefined, error: null};
  const profileErr = profileResult.error ?? profileResult.data?.customerUpdate.userErrors[0]?.message ?? null;

  const shouldUpdateMarketing = !profileErr && typeof input.acceptsMarketing === 'boolean';
  const marketingResult = shouldUpdateMarketing
    ? await adminQuery<{customerEmailMarketingConsentUpdate: {userErrors: Array<{message: string}>}}>(
        env,
        MARKETING_UPDATE,
        {
          input: {
            customerId,
            emailMarketingConsent: {
              marketingState: input.acceptsMarketing ? 'SUBSCRIBED' : 'UNSUBSCRIBED',
              marketingOptInLevel: 'SINGLE_OPT_IN',
              consentUpdatedAt: new Date().toISOString(),
            },
          },
        },
      )
    : {data: undefined, error: null};
  const marketingErr =
    marketingResult.error ?? marketingResult.data?.customerEmailMarketingConsentUpdate.userErrors[0]?.message ?? null;

  return profileErr ?? marketingErr;
}

export async function getFullCustomer(env: Env, customerId: string) {
  const {data, error} = await adminQuery<{customer: Record<string, unknown> | null}>(env, FULL_CUSTOMER_QUERY, {
    id: customerId,
  });
  const raw = data?.customer ?? null;
  const rawOrders = (raw?.orders as {nodes?: Array<Record<string, unknown>>} | undefined)?.nodes ?? [];
  const orders = rawOrders.map((o) => ({
    ...o,
    shippingLine: (o.shippingLines as {nodes?: Array<{title: string}>} | undefined)?.nodes?.[0] ?? null,
  }));
  const rawAddresses = (raw?.addressesV2 as {nodes?: Array<Record<string, unknown>>} | undefined)?.nodes ?? [];
  const customer: Record<string, unknown> | null = raw
    ? {
        ...raw,
        hasPassword: Boolean((raw.passwordHash as Value)?.value),
        passwordHash: undefined,
        addresses: rawAddresses,
        orders: {nodes: orders},
      }
    : null;
  return {customer, error: customer ? null : (error ?? 'Customer not found')};
}

export async function createCustomerAddress(
  env: Env,
  customerId: string,
  address: AddressInput,
  setAsDefault = false,
) {
  const {data, error} = await adminQuery<{
    customerAddressCreate: {address: {id: string} | null; userErrors: Array<{message: string}>};
  }>(env, ADDRESS_CREATE, {customerId, address, setAsDefault});
  return {
    addressId: data?.customerAddressCreate.address?.id ?? null,
    error: error ?? data?.customerAddressCreate.userErrors[0]?.message ?? null,
  };
}

export async function updateCustomerAddress(
  env: Env,
  customerId: string,
  addressId: string,
  address: AddressInput,
  setAsDefault = false,
) {
  const {data, error} = await adminQuery<{
    customerAddressUpdate: {address: {id: string} | null; userErrors: Array<{message: string}>};
  }>(env, ADDRESS_UPDATE, {customerId, addressId, address, setAsDefault});
  return error ?? data?.customerAddressUpdate.userErrors[0]?.message ?? null;
}

export async function deleteCustomerAddress(env: Env, customerId: string, addressId: string) {
  const {data, error} = await adminQuery<{
    customerAddressDelete: {userErrors: Array<{message: string}>};
  }>(env, ADDRESS_DELETE, {customerId, addressId});
  return error ?? data?.customerAddressDelete.userErrors[0]?.message ?? null;
}

export async function setDefaultCustomerAddress(env: Env, customerId: string, addressId: string) {
  const {data, error} = await adminQuery<{
    customerUpdateDefaultAddress: {userErrors: Array<{message: string}>};
  }>(env, ADDRESS_DEFAULT, {customerId, addressId});
  return error ?? data?.customerUpdateDefaultAddress.userErrors[0]?.message ?? null;
}
