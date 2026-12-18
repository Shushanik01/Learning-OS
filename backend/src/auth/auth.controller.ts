import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import type { Env } from '../config/env.js';
import { CurrentSession } from './auth.guard.js';
import {
  ConfirmTotpSchema,
  LoginSchema,
  RegenerateRecoveryCodesSchema,
  RegisterSchema,
  type ConfirmTotpDto,
  type LoginDto,
  type RegenerateRecoveryCodesDto,
  type RegisterDto,
} from './auth.schemas.js';
import { AuthService, type SignedIn } from './auth.service.js';
import { Public } from './public.decorator.js';
import { requestContext } from './request-context.js';
import type { AuthenticatedSession } from './session.service.js';
import {
  clearSessionCookie,
  sessionCookieName,
  setSessionCookie,
} from './session-cookie.js';

@Controller('auth')
export class AuthController {
  private readonly isProduction: boolean;
  private readonly cookieName: string;

  constructor(
    private readonly auth: AuthService,
    config: ConfigService<Env, true>,
  ) {
    this.isProduction = config.get('NODE_ENV', { infer: true }) === 'production';
    this.cookieName = sessionCookieName(this.isProduction);
  }

  /** Setup step 1: create the account, answer with the TOTP secret and QR code. */
  @Public()
  @Post('register')
  register(@Body({ schema: RegisterSchema }) dto: RegisterDto, @Req() req: Request) {
    return this.auth.register(dto, requestContext(req));
  }

  /** Setup step 2: the first authenticator code switches TOTP on and signs the user in. */
  @Public()
  @Post('totp/confirm')
  async confirmTotp(
    @Body({ schema: ConfirmTotpSchema }) dto: ConfirmTotpDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.respondSignedIn(res, await this.auth.confirmTotp(dto, requestContext(req)));
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(
    @Body({ schema: LoginSchema }) dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.respondSignedIn(res, await this.auth.login(dto, requestContext(req)));
  }

  @Post('logout')
  @HttpCode(204)
  async logout(
    @CurrentSession() session: AuthenticatedSession,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.logout(session, requestContext(req));
    clearSessionCookie(res, this.cookieName, this.isProduction);
  }

  /** Who am I, plus the CSRF token the frontend must send on every write. */
  @Get('session')
  session(@CurrentSession() session: AuthenticatedSession) {
    return this.auth.session(session);
  }

  @Post('recovery-codes/regenerate')
  @HttpCode(200)
  regenerateRecoveryCodes(
    @CurrentSession() session: AuthenticatedSession,
    @Body({ schema: RegenerateRecoveryCodesSchema }) dto: RegenerateRecoveryCodesDto,
    @Req() req: Request,
  ) {
    return this.auth.regenerateRecoveryCodes(session, dto, requestContext(req));
  }

  private respondSignedIn<Extra>(res: Response, signedIn: SignedIn<Extra>) {
    setSessionCookie(res, this.cookieName, signedIn.token, this.isProduction);
    // Never cache: the body holds a CSRF token (and, once, recovery codes).
    res.setHeader('Cache-Control', 'no-store');
    return signedIn.body;
  }
}
