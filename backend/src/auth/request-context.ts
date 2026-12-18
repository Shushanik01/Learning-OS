import type { Request } from 'express';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What the audit trail and the session row record about the caller. */
export interface RequestContext {
  /** Best effort: behind the proxy the real address is unverified (api-routing.md, Q4). */
  ip: string | null;
  /** Sent by the client, so it is cut to the column size. */
  userAgent: string | null;
  /** X-Request-Id: ties an audit event to its log lines. */
  requestId: string | null;
}

export function requestContext(req: Request): RequestContext {
  const userAgent = req.headers['user-agent'];
  const id = (req as { id?: unknown }).id;
  return {
    ip: req.ip?.slice(0, 45) ?? null,
    userAgent: typeof userAgent === 'string' ? userAgent.slice(0, 255) : null,
    requestId: typeof id === 'string' && UUID.test(id) ? id : null,
  };
}
