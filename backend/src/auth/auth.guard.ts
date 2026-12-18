import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { Env } from '../config/env.js';
import { CSRF_HEADER } from './auth.constants.js';
import { AuthCryptoService } from './auth-crypto.service.js';
import { IS_PUBLIC_KEY } from './public.decorator.js';
import { readCookie, sessionCookieName } from './session-cookie.js';
import { type AuthenticatedSession, SessionService } from './session.service.js';

export type AuthedRequest = Request & { auth?: AuthenticatedSession };

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** The session of the current request (only on routes that are not @Public). */
export const CurrentSession = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedSession => {
    const session = context.switchToHttp().getRequest<AuthedRequest>().auth;
    if (session === undefined) throw new UnauthorizedException();
    return session;
  },
);

/**
 * Global guard, three checks in this order:
 * 1. Origin (all state-changing requests, public ones too): a browser always
 *    sends Origin on cross-site POSTs; if it is present it must be our frontend.
 * 2. Session cookie -> valid, not expired session (unless @Public).
 * 3. CSRF token header on state-changing requests. SameSite=Lax already blocks
 *    most cross-site requests; the token is the second, independent layer.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  private readonly cookieName: string;
  private readonly appOrigin: string | undefined;

  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    private readonly crypto: AuthCryptoService,
    config: ConfigService<Env, true>,
  ) {
    this.cookieName = sessionCookieName(
      config.get('NODE_ENV', { infer: true }) === 'production',
    );
    this.appOrigin = config.get('APP_ORIGIN', { infer: true });
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const stateChanging = !SAFE_METHODS.has(req.method);

    if (stateChanging) this.assertOrigin(req);

    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(
      IS_PUBLIC_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (isPublic === true) return true;

    const token = readCookie(req, this.cookieName);
    if (token === undefined) throw new UnauthorizedException('Not signed in');
    const session = await this.sessions.validate(token);
    if (session === null) throw new UnauthorizedException('Not signed in');

    if (stateChanging) {
      const sent = req.headers[CSRF_HEADER];
      const expected = this.crypto.csrfTokenFor(session.sessionId);
      if (typeof sent !== 'string' || !this.crypto.safeEqual(sent, expected)) {
        throw new ForbiddenException('Invalid CSRF token');
      }
    }

    req.auth = session;
    return true;
  }

  /**
   * Compared with APP_ORIGIN, never with Host: behind the proxy Host is the
   * backend's own address (api-routing.md, Q3). A request without Origin
   * (curl, server-to-server) is allowed here; it still needs the CSRF token.
   */
  private assertOrigin(req: Request): void {
    const origin = req.headers.origin;
    if (origin === undefined) return;
    if (this.appOrigin === undefined || origin !== this.appOrigin) {
      throw new ForbiddenException('Origin not allowed');
    }
  }
}
