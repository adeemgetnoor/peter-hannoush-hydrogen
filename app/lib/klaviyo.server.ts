// Klaviyo Events API. Each event triggers a Klaviyo flow whose email the team edits in Klaviyo.
// Env: KLAVIYO_PRIVATE_KEY (Klaviyo > Settings > API keys, scope Events: write, Profiles: write).
const REVISION = '2024-10-15';

export async function trackEvent(
  env: Env,
  metric: string,
  profile: {email: string; firstName?: string | null},
  properties: Record<string, unknown>,
  uniqueId?: string,
) {
  const res = await fetch('https://a.klaviyo.com/api/events', {
    method: 'POST',
    headers: {
      Authorization: `Klaviyo-API-Key ${env.KLAVIYO_PRIVATE_KEY}`,
      revision: REVISION,
      accept: 'application/vnd.api+json',
      'content-type': 'application/vnd.api+json',
    },
    body: JSON.stringify({
      data: {
        type: 'event',
        attributes: {
          properties,
          metric: {data: {type: 'metric', attributes: {name: metric}}},
          profile: {
            data: {
              type: 'profile',
              attributes: {email: profile.email, ...(profile.firstName ? {first_name: profile.firstName} : {})},
            },
          },
          ...(uniqueId ? {unique_id: uniqueId} : {}),
        },
      },
    }),
  });
  if (!res.ok) {
    // Klaviyo's reason (bad key, missing scope, invalid email). No key or profile data is logged.
    const detail = await res.text().catch(() => '');
    console.error(`[klaviyo] ${metric} event rejected: ${res.status} ${detail.slice(0, 300)}`);
  }
  return res.ok;
}
