/** Agreed auth policy (SRS section 12 and the "Three-Hour Login Lockout" addendum). */

export const MAX_FAILED_ATTEMPTS = 3;
export const LOCKOUT_MS = 3 * 60 * 60 * 1000;

export const SESSION_IDLE_MS = 14 * 24 * 60 * 60 * 1000;
export const SESSION_ABSOLUTE_MS = 30 * 24 * 60 * 60 * 1000;
/** lastSeenAt is refreshed at most this often, so a page load is not a database write. */
export const SESSION_TOUCH_INTERVAL_MS = 5 * 60 * 1000;

export const RECOVERY_CODE_COUNT = 10;

export const PASSWORD_MIN_LENGTH = 12;
/** Upper bound so a huge "password" cannot be used to burn CPU in Argon2. */
export const PASSWORD_MAX_LENGTH = 128;

export const CSRF_HEADER = 'x-csrf-token';
export const TOTP_ISSUER = 'Learning OS';


