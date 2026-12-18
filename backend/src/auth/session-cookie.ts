import type { Request, Response } from 'express';
import { SESSION_ABSOLUTE_MS } from './auth.constants.js';

/**
 * In production the cookie uses the `__Host-` prefix: the browser then accepts
 * it only with Secure, Path=/ and no Domain, so a sibling subdomain cannot
 * overwrite it (api-routing.md, section 4). That prefix needs HTTPS, so local
 * development over http uses a plain name.
 */
export function sessionCookieName(isProduction: boolean): string {
  return isProduction ? '__Host-sid' : 'sid';
}

/** Minimal Cookie header parser (no cookie-parser dependency needed). */
export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (header === undefined) return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) {
      const value = part.slice(index + 1).trim();
      return value === '' ? undefined : value;
    }
  }
  return undefined;
}

export function setSessionCookie(
  res: Response,
  name: string,
  token: string,
  isProduction: boolean,
): void {
  res.cookie(name, token, {
    httpOnly: true, // JavaScript on the page cannot read it, so XSS cannot steal it
    secure: isProduction,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_ABSOLUTE_MS, // the server still enforces the idle timeout
  });
}

export function clearSessionCookie(
  res: Response,
  name: string,
  isProduction: boolean,
): void {
  res.clearCookie(name, {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax',
    path: '/',
  });
}
