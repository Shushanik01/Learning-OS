import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from './auth.constants.js';

/**
 * Agreed policy: minimum 12 characters, NO composition rules (no "must contain
 * a digit"), and a check against common passwords.
 *
 * Only passwords of 12+ characters can reach this list, so it holds the
 * common long ones. It is a starter list: for stronger protection swap it for
 * a larger public list (for example the top 100k, filtered to 12+ characters).
 */
const COMMON_PASSWORDS = new Set([
  'password1234',
  'password12345',
  'password123456',
  'passw0rd1234',
  'iloveyou1234',
  'iloveyou12345',
  'qwertyuiop12',
  'qwertyuiopas',
  'qwertyuiopasdf',
  'qwertyuiop123',
  'qwerty123456',
  'qwerty1234567',
  'asdfghjkl123',
  'asdfghjklzxc',
  'zxcvbnm12345',
  '1qaz2wsx3edc',
  '1q2w3e4r5t6y',
  '1q2w3e4r5t6y7u',
  'q1w2e3r4t5y6',
  'abc123456789',
  'abcdefghijkl',
  'abcd12345678',
  'administrator',
  'administrator1',
  'letmein12345',
  'welcome12345',
  'welcome123456',
  'changeme1234',
  'changemenow',
  'trustno1trustno1',
  'superman1234',
  'baseball1234',
  'football1234',
  'monkey123456',
  'dragon123456',
  'master123456',
  'shadow123456',
  'sunshine1234',
  'princess1234',
  'starwars1234',
  'whatever1234',
  'freedom12345',
  'computer1234',
  'internet1234',
  'mypassword12',
  'mypassword123',
  'mypassword1234',
  'thisisapassword',
  'yourpassword',
  'letmeinletmein',
  'passwordpassword',
  'learningos1234',
  'learningos12345',
]);

const KEYBOARD_RUNS = [
  'qwertyuiopasdfghjklzxcvbnm',
  'abcdefghijklmnopqrstuvwxyz',
  '0123456789012345678901234567890',
];

function isRunOf(value: string, source: string): boolean {
  const reversed = source.split('').reverse().join('');
  return source.includes(value) || reversed.includes(value);
}

/** Returns a human-readable problem, or undefined when the password is acceptable. */
export function checkPasswordPolicy(password: string): string | undefined {
  // NFKC so look-alike forms of one character count as one.
  const normalized = password.normalize('NFKC');
  // Length counts characters (code points), not UTF-16 units.
  const length = Array.from(normalized).length;

  if (length < PASSWORD_MIN_LENGTH) {
    return `Password must be at least ${PASSWORD_MIN_LENGTH} characters long`;
  }
  if (length > PASSWORD_MAX_LENGTH) {
    return `Password must be at most ${PASSWORD_MAX_LENGTH} characters long`;
  }

  const lowered = normalized.toLowerCase();
  if (
    COMMON_PASSWORDS.has(lowered) ||
    new Set(lowered).size === 1 ||
    KEYBOARD_RUNS.some((run) => isRunOf(lowered, run))
  ) {
    return 'This password is too common or too predictable';
  }
  return undefined;
}
