// The ISO user (KAN-2581, KAN-2590) as SIT cases see it: who to sign in as, in which tenant. Seeded by
// scripts/iso/seed-iso-user.mjs on a development or demo stack; the password is read from the environment and is never
// written to a log or a report. Without ISO_USER_PASSWORD the documented demo default applies, which is also what the
// seeding script uses under its guard. Plain JavaScript so it runs under node, tsx and the SIT console; the username and
// tenant repeat apps/api/src/modules/isoUserSeed.ts (tests/iso-user-seed.test.ts keeps them equal).

export const ISO_USERNAME = "iso";
export const ISO_TENANT_SLUG = "default";

/** { tenantSlug, username, password } for a sign-in body. Never log the result. */
export function isoCredentials(env = process.env) {
  const password = env.ISO_USER_PASSWORD;
  return { tenantSlug: ISO_TENANT_SLUG, username: ISO_USERNAME, password: password !== undefined && password !== "" ? password : "password" };
}
