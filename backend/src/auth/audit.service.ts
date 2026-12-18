import { Injectable, Logger } from '@nestjs/common';
import type { Prisma, SecurityEventType } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { RequestContext } from './request-context.js';

interface AuditInput {
  type: SecurityEventType;
  context: RequestContext;
  userId?: string | null;
  identifierHash?: string | null;
  /** Never put passwords, codes, tokens or the email here. */
  metadata?: Prisma.InputJsonValue;
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * An audit write that fails is logged but does not turn a successful login
   * into an error (and does not turn a failed one into a 500).
   */
  async record(input: AuditInput): Promise<void> {
    try {
      await this.prisma.securityAuditEvent.create({
        data: {
          type: input.type,
          userId: input.userId ?? null,
          identifierHash: input.identifierHash ?? null,
          ipAddress: input.context.ip,
          userAgent: input.context.userAgent,
          requestId: input.context.requestId,
          metadata: input.metadata,
        },
      });
    } catch (error) {
      this.logger.error({
        err: error instanceof Error ? error : new Error(String(error)),
        eventType: input.type,
        requestId: input.context.requestId,
      });
    }
  }
}
