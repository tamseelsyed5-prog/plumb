import { ServerError, server } from './server.ts';

/** The auth endpoints this app uses. Their own client library would add weight for a dozen plain requests. */

/** Codes of the auth library, in words a person can act on. */
const WORDS: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: 'That email and password do not belong together.',
  INVALID_PASSWORD: 'That is not your current password.',
  INVALID_EMAIL: 'That does not look like an email address.',
  VALIDATION_ERROR: 'That does not look like an email address.',
  EMAIL_NOT_VERIFIED: 'Confirm your email address first. A new link is on its way to you.',
  PASSWORD_TOO_SHORT: 'Use at least 8 characters.',
  PASSWORD_TOO_LONG: 'Use at most 128 characters.',
  USER_ALREADY_EXISTS: 'There is already an account with this email. Sign in instead.',
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: 'There is already an account with this email. Sign in instead.',
  SESSION_EXPIRED: 'For your safety, sign out and in again first.',
  SESSION_NOT_FRESH: 'For your safety, sign out and in again first.',
  INVALID_TOKEN: 'This link no longer works. Ask for a new one.',
  TOKEN_EXPIRED: 'This link no longer works. Ask for a new one.',
  EMAIL_PASSWORD_SIGN_UP_DISABLED: 'This server does not take new accounts.',
};
export function inWords(code: string, otherwise = 'That did not work. Try again in a moment.'): string {
  return WORDS[code.toUpperCase()] ?? otherwise;
}

async function auth<T = unknown>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  try {
    return await server<T>(method, `/auth${path}`, body ?? (method === 'POST' ? {} : undefined));
  } catch (e) {
    if (!(e instanceof ServerError) || e.status === 0) throw e;
    const message =
      e.status === 429 ? 'Too many attempts. Wait a minute and try again.' : inWords(e.code, e.message);
    throw new ServerError(e.status, e.code, message);
  }
}

export const signIn = (email: string, password: string) =>
  auth('POST', '/sign-in/email', { email, password, callbackURL: '/account' });

/** `needsMail` when the address has to be confirmed before the account can be used. */
export async function signUp(name: string, email: string, password: string): Promise<{ needsMail: boolean }> {
  const r = await auth<{ token: string | null }>('POST', '/sign-up/email', {
    name,
    email,
    password,
    callbackURL: '/account',
  });
  return { needsMail: r.token === null };
}

/** Leaves the app for the provider's page, which sends the person back to `next`. */
export async function signInWith(provider: string, next: string): Promise<void> {
  const r = await auth<{ url: string }>('POST', '/sign-in/social', {
    provider,
    callbackURL: next,
    errorCallbackURL: '/account',
  });
  location.assign(r.url);
}
export const signOut = () => auth('POST', '/sign-out');

export const sendConfirmation = (email: string) =>
  auth('POST', '/send-verification-email', { email, callbackURL: '/account' });
export const askForReset = (email: string) =>
  auth('POST', '/request-password-reset', { email, redirectTo: '/account/reset' });
export const resetPassword = (token: string, newPassword: string) =>
  auth('POST', '/reset-password', { token, newPassword });
export const changePassword = (currentPassword: string, newPassword: string) =>
  auth('POST', '/change-password', { currentPassword, newPassword, revokeOtherSessions: true });
export const rename = (name: string) => auth('POST', '/update-user', { name });

export interface DeviceSession {
  id: string;
  token: string;
  userAgent?: string | null;
  createdAt: string;
  updatedAt: string;
}
export const listSessions = () => auth<DeviceSession[]>('GET', '/list-sessions');
export const currentSession = () => auth<{ session: DeviceSession } | null>('GET', '/get-session');
export const endSession = (token: string) => auth('POST', '/revoke-session', { token });
export const endOtherSessions = () => auth('POST', '/revoke-other-sessions');
/** How this person can sign in: `credential` for a password, or a provider's name. */
export const listWays = () => auth<{ providerId: string }[]>('GET', '/list-accounts');

export const deleteAccount = (password: string | undefined) => auth('POST', '/delete-user', { password });

// Checked in order: most browsers also carry the name of the one they are built on.
const BROWSERS: readonly [RegExp, string][] = [
  [/Edg/, 'Edge'],
  [/OPR|Opera/, 'Opera'],
  [/SamsungBrowser/, 'Samsung Internet'],
  [/Firefox|FxiOS/, 'Firefox'],
  [/Chrome|CriOS/, 'Chrome'],
  [/Safari/, 'Safari'],
];
const SYSTEMS: readonly [RegExp, string][] = [
  [/iPhone/, 'iPhone'],
  [/iPad/, 'iPad'],
  [/Android/, 'Android'],
  [/Windows/, 'Windows'],
  [/Mac OS X|Macintosh/, 'Mac'],
  [/CrOS/, 'ChromeOS'],
  [/Linux/, 'Linux'],
];
/** "Chrome on Windows". Good enough to recognize a device by, which is all it is for. */
export function deviceName(userAgent: string | null | undefined): string {
  const find = (list: typeof BROWSERS) => list.find(([test]) => test.test(userAgent ?? ''))?.[1];
  return [find(BROWSERS), find(SYSTEMS)].filter(Boolean).join(' on ') || 'Unknown device';
}

/** Only an address inside the app. Anything else could send someone who just signed in to another site. */
export function safeNext(next: string | null): string {
  if (!next?.startsWith('/') || !URL.canParse(next, 'https://app.invalid')) return '/account';
  const u = new URL(next, 'https://app.invalid');
  return u.origin === 'https://app.invalid' ? u.pathname + u.search : '/account';
}
