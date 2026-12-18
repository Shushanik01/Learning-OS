import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import type { Env } from '../config/env.js';
import type { SecurityEventType } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from './audit.service.js';
import { AuthCryptoService } from './auth-crypto.service.js';
import type {
  ConfirmTotpDto,
  LoginDto,
  RegenerateRecoveryCodesDto,
  RegisterDto,
} from './auth.schemas.js';
import { LockoutService } from './lockout.service.js';
import { PasswordService } from './password.service.js';
import { RecoveryCodesService } from './recovery-codes.service.js';
import type { RequestContext } from './request-context.js';
import { SessionService, type AuthenticatedSession } from './session.service.js';
import { TotpService } from './totp.service.js';

/** Held while registering, so two simultaneous registrations cannot both win. */
const REGISTRATION_LOCK_ID = 7_305_001;

/** Same text for every failure, so a response never says which part was wrong. */
const INVALID_CREDENTIALS = 'Invalid credentials';

export interface SessionBody {
  user: { id: string; email: string };
  csrfToken: string;
}

/** What the controller needs: a body for the client and a token for the cookie. */
export interface SignedIn<Extra = object> {
  token: string;
  body: SessionBody & Extra;
}

interface Credentials {
  email: string;
  password: string;
  totpCode?: string;
  recoveryCode?: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly crypto: AuthCryptoService,
    private readonly passwords: PasswordService,
    private readonly totp: TotpService,
    private readonly recovery: RecoveryCodesService,
    private readonly lockout: LockoutService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
  ) {}

  // ---------------------------------------------------------------------
  // Step 1 of setup: create the account (without a working login yet)
  // ---------------------------------------------------------------------

  /**
   * Allowed only with the one-time SETUP_TOKEN and only while no account has
   * finished setup (a user whose TOTP is confirmed). An account that never
   * confirmed TOTP is replaced, otherwise one abandoned setup would lock the
   * owner out of a single-user app forever.
   *
   * The account cannot log in yet: login needs TOTP, and TOTP is confirmed in step 2.
   */
  async register(dto: RegisterDto, context: RequestContext) {
    const setupToken = this.config.get('SETUP_TOKEN', { infer: true });
    // Hash both sides first: equal length, so the comparison does not leak length.
    const tokenOk =
      setupToken !== undefined &&
      this.crypto.safeEqual(
        this.crypto.sha256Hex(dto.setupToken),
        this.crypto.sha256Hex(setupToken),
      );
    // One message for "no token configured", "wrong token" and "already set
    // up", so the endpoint does not tell an attacker which one it is.
    const unavailable = new ForbiddenException('Registration is not available');
    if (!tokenOk) throw unavailable;

    const userId = randomUUID();
    const passwordHash = await this.passwords.hash(dto.password);
    const secret = this.totp.generateSecret();

    const created = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${REGISTRATION_LOCK_ID})`;
      if ((await tx.userTotpSettings.count({ where: { isEnabled: true } })) > 0) {
        return false;
      }
      await tx.appUser.deleteMany({});
      await tx.appUser.create({
        data: {
          id: userId,
          email: dto.email,
          passwordHash,
          totpSettings: {
            create: { encryptedSecret: this.crypto.encrypt(secret, userId) },
          },
        },
      });
      return true;
    });
    if (!created) throw unavailable;

    await this.audit.record({
      type: 'USER_REGISTERED',
      userId,
      identifierHash: this.crypto.identifierHash(dto.email),
      context,
    });

    const uri = this.totp.uri(secret, dto.email);
    return {
      // Shown once, for manual entry if the QR code cannot be scanned.
      secret,
      otpauthUri: uri,
      qrCodeDataUrl: await this.totp.qrCodeDataUrl(uri),
    };
  }

  // ---------------------------------------------------------------------
  // Step 2 of setup: prove the authenticator works, get recovery codes
  // ---------------------------------------------------------------------

  async confirmTotp(
    dto: ConfirmTotpDto,
    context: RequestContext,
  ): Promise<SignedIn<{ recoveryCodes: string[] }>> {
    const { user } = await this.authenticate(dto, 'enroll', context);

    const recoveryCodes = await this.prisma.$transaction(async (tx) => {
      await tx.userTotpSettings.update({
        where: { userId: user.id },
        data: { isEnabled: true, confirmedAt: new Date() },
      });
      return this.recovery.replaceAll(user.id, tx);
    });

    const identifierHash = this.crypto.identifierHash(user.email);
    await this.audit.record({ type: 'TOTP_ENABLED', userId: user.id, identifierHash, context });
    await this.audit.record({
      type: 'RECOVERY_CODES_GENERATED',
      userId: user.id,
      identifierHash,
      context,
    });
    const signedIn = await this.startSession(user, context);
    return { token: signedIn.token, body: { ...signedIn.body, recoveryCodes } };
  }

  // ---------------------------------------------------------------------
  // Login: email + password + TOTP (or one recovery code), every time
  // ---------------------------------------------------------------------

  async login(
    dto: LoginDto,
    context: RequestContext,
  ): Promise<SignedIn<{ recoveryCodesRemaining?: number }>> {
    const { user, usedRecoveryCode } = await this.authenticate(dto, 'login', context);
    const signedIn = await this.startSession(user, context);
    if (!usedRecoveryCode) return signedIn;
    return {
      token: signedIn.token,
      body: {
        ...signedIn.body,
        recoveryCodesRemaining: await this.recovery.remaining(user.id),
      },
    };
  }

  async logout(session: AuthenticatedSession, context: RequestContext): Promise<void> {
    await this.sessions.revoke(session.sessionId);
    await this.audit.record({
      type: 'LOGOUT',
      userId: session.userId,
      identifierHash: this.crypto.identifierHash(session.email),
      context,
    });
  }

  session(session: AuthenticatedSession): SessionBody {
    return {
      user: { id: session.userId, email: session.email },
      csrfToken: this.crypto.csrfTokenFor(session.sessionId),
    };
  }

  /** Needs a fresh TOTP code even with a valid session, so a stolen session alone cannot do it. */
  async regenerateRecoveryCodes(
    session: AuthenticatedSession,
    dto: RegenerateRecoveryCodesDto,
    context: RequestContext,
  ): Promise<{ recoveryCodes: string[] }> {
    const identifierHash = this.crypto.identifierHash(session.email);
    const lockedNow = await this.chargeAttempt(identifierHash, session.userId, context);

    const settings = await this.prisma.userTotpSettings.findUnique({
      where: { userId: session.userId },
    });
    const accepted =
      settings?.isEnabled === true &&
      (await this.acceptTotp(settings, session.userId, dto.totpCode));
    if (!accepted) {
      await this.recordFailure('TOTP_VERIFICATION_FAILED', {
        userId: session.userId,
        identifierHash,
        context,
        lockedNow,
      });
      throw new ForbiddenException('Invalid code');
    }

    await this.lockout.reset(identifierHash);
    const recoveryCodes = await this.recovery.replaceAll(session.userId);
    await this.audit.record({
      type: 'RECOVERY_CODES_GENERATED',
      userId: session.userId,
      identifierHash,
      context,
    });
    return { recoveryCodes };
  }

  // ---------------------------------------------------------------------
  // Internals
  // ---------------------------------------------------------------------

  /**
   * The one place where credentials are checked, for login and for the TOTP
   * confirmation. Every failure, whatever the reason, gives the same response
   * and counts toward the lockout, including failures for emails that do not exist.
   */
  private async authenticate(credentials: Credentials, mode: 'login' | 'enroll', context: RequestContext) {
    const identifierHash = this.crypto.identifierHash(credentials.email);
    const lockedNow = await this.chargeAttempt(identifierHash, null, context);

    const user = await this.prisma.appUser.findUnique({
      where: { email: credentials.email },
      include: { totpSettings: true },
    });
    // Runs Argon2 even when the user does not exist (constant work).
    const passwordOk = await this.passwords.verify(user?.passwordHash, credentials.password);
    const settings = user?.totpSettings ?? null;
    const readyForMode = settings !== null && settings.isEnabled === (mode === 'login');

    if (user === null || !passwordOk || settings === null || !readyForMode) {
      await this.recordFailure('LOGIN_FAILED', {
        userId: passwordOk ? user?.id : undefined,
        identifierHash,
        context,
        lockedNow,
      });
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    let usedRecoveryCode = false;
    if (credentials.totpCode !== undefined) {
      if (!(await this.acceptTotp(settings, user.id, credentials.totpCode))) {
        await this.recordFailure('TOTP_VERIFICATION_FAILED', {
          userId: user.id,
          identifierHash,
          context,
          lockedNow,
        });
        throw new UnauthorizedException(INVALID_CREDENTIALS);
      }
    } else if (credentials.recoveryCode !== undefined && mode === 'login') {
      if (!(await this.recovery.consume(user.id, credentials.recoveryCode))) {
        await this.recordFailure('RECOVERY_CODE_FAILED', {
          userId: user.id,
          identifierHash,
          context,
          lockedNow,
        });
        throw new UnauthorizedException(INVALID_CREDENTIALS);
      }
      usedRecoveryCode = true;
      await this.audit.record({ type: 'RECOVERY_CODE_USED', userId: user.id, identifierHash, context });
    } else {
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }

    await this.lockout.reset(identifierHash);
    return { user, usedRecoveryCode };
  }

  /**
   * Counts this attempt (before checking anything) and refuses it when the
   * account is already locked. Returns true when this very attempt triggered the lockout.
   */
  private async chargeAttempt(
    identifierHash: string,
    userId: string | null,
    context: RequestContext,
  ): Promise<boolean> {
    const attempt = await this.lockout.registerAttempt(identifierHash);
    if (!attempt.blocked) return attempt.lockedNow;

    await this.audit.record({ type: 'LOGIN_BLOCKED', userId, identifierHash, context });
    const minutes = Math.ceil(attempt.retryAfterSeconds / 60);
    throw new HttpException(
      `Too many failed attempts. Try again in about ${minutes} minute${minutes === 1 ? '' : 's'}.`,
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  private async recordFailure(
    type: SecurityEventType,
    details: {
      userId?: string | undefined;
      identifierHash: string;
      context: RequestContext;
      lockedNow: boolean;
    },
  ): Promise<void> {
    const { lockedNow, ...rest } = details;
    await this.audit.record({ type, ...rest });
    if (lockedNow) await this.audit.record({ type: 'ACCOUNT_LOCKED', ...rest });
  }

  /**
   * Checks a TOTP code and remembers its time step. The UPDATE only succeeds
   * if no equal or later step was stored, so even two simultaneous requests
   * with the same code cannot both pass.
   */
  private async acceptTotp(
    settings: { encryptedSecret: string; lastUsedStep: number | null },
    userId: string,
    code: string,
  ): Promise<boolean> {
    const secret = this.crypto.decrypt(settings.encryptedSecret, userId);
    const check = this.totp.verify(secret, code, settings.lastUsedStep);
    if (!check.valid) return false;
    const updated = await this.prisma.userTotpSettings.updateMany({
      where: {
        userId,
        OR: [{ lastUsedStep: null }, { lastUsedStep: { lt: check.timeStep } }],
      },
      data: { lastUsedStep: check.timeStep },
    });
    return updated.count === 1;
  }

  private async startSession(
    user: { id: string; email: string },
    context: RequestContext,
  ): Promise<SignedIn> {
    const { token, sessionId } = await this.sessions.create(user.id, context);
    await this.audit.record({
      type: 'LOGIN_SUCCESS',
      userId: user.id,
      identifierHash: this.crypto.identifierHash(user.email),
      context,
    });
    return {
      token,
      body: {
        user: { id: user.id, email: user.email },
        csrfToken: this.crypto.csrfTokenFor(sessionId),
      },
    };
  }
}
