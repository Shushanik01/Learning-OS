import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  SESSION_ABSOLUTE_MS,
  SESSION_IDLE_MS,
  SESSION_TOUCH_INTERVAL_MS,
} from './auth.constants.js';
import { AuthCryptoService } from './auth-crypto.service.js';
import type { RequestContext } from './request-context.js';

export interface AuthenticatedSession {
  sessionId: string;
  userId: string;
  email: string;
}

@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: AuthCryptoService,
  ) {}

  /**
   * Always a NEW random token (never reuse one from before login), which
   * prevents session fixation. The token goes into the cookie; the database
   * keeps only its hash.
   */
  async create(
    userId: string,
    context: RequestContext,
  ): Promise<{ token: string; sessionId: string }> {
    const token = this.crypto.randomToken();
    const now = Date.now();
    // Housekeeping on the way: expired sessions of this user are dead weight.
    await this.prisma.authSession.deleteMany({
      where: {
        userId,
        OR: [
          { absoluteExpiresAt: { lte: new Date(now) } },
          { lastSeenAt: { lte: new Date(now - SESSION_IDLE_MS) } },
        ],
      },
    });
    const session = await this.prisma.authSession.create({
      data: {
        userId,
        tokenHash: this.crypto.sha256Hex(token),
        absoluteExpiresAt: new Date(now + SESSION_ABSOLUTE_MS),
        ipAddress: context.ip,
        userAgent: context.userAgent,
      },
    });
    return { token, sessionId: session.id };
  }

  /** Returns the session if the token is known and neither timeout has passed. */
  async validate(token: string): Promise<AuthenticatedSession | null> {
    const session = await this.prisma.authSession.findUnique({
      where: { tokenHash: this.crypto.sha256Hex(token) },
      include: { user: { select: { id: true, email: true } } },
    });
    if (session === null) return null;

    const now = Date.now();
    const idleExpired = session.lastSeenAt.getTime() <= now - SESSION_IDLE_MS;
    const absoluteExpired = session.absoluteExpiresAt.getTime() <= now;
    if (idleExpired || absoluteExpired) {
      await this.prisma.authSession.deleteMany({ where: { id: session.id } });
      return null;
    }

    // Sliding idle timeout, written at most every few minutes.
    if (session.lastSeenAt.getTime() <= now - SESSION_TOUCH_INTERVAL_MS) {
      await this.prisma.authSession.update({
        where: { id: session.id },
        data: { lastSeenAt: new Date(now) },
      });
    }
    return {
      sessionId: session.id,
      userId: session.user.id,
      email: session.user.email,
    };
  }

  async revoke(sessionId: string): Promise<void> {
    await this.prisma.authSession.deleteMany({ where: { id: sessionId } });
  }
}
