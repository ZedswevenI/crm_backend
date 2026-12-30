import { createHash, randomBytes } from 'crypto';

// These values were written in the code, which was public. SHA-256 only, so they are not published again
const PUBLIC = new Set([
  '7676aaafb027c825bd9abab78b234070e702752f625b752e55e55b48e607e358',
  '28d2474fcd242c89176c19c793986132af274aa27945a6710207bc278f65fb18'
]);
const problem = (value) => (!value ? 'is missing' : value.length < 16 ? 'is too short' : PUBLIC.has(createHash('sha256').update(value).digest('hex')) ? 'is a value that was public' : null);

/**
 * A key for signing logins. Without a safe one in .env a random key is used until the next restart: the portal keeps
 * working and nobody can forge a login, but every restart signs everybody out. Set the key in .env to avoid that.
 */
const signingKey = (name) => {
  const why = problem(process.env[name]);
  if (!why) return process.env[name];
  console.error(`[Security] ${name} ${why}. A temporary key is used: everybody has to sign in again after each restart. Set ${name} in .env to a long random value.`);
  return randomBytes(48).toString('base64url');
};

export const ACCESS_SECRET = signingKey('JWT_ACCESS_SECRET');
export const REFRESH_SECRET = signingKey('JWT_REFRESH_SECRET');
export const RESET_SECRET = signingKey('JWT_SECRET');
