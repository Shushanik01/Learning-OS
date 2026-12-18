import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createHash } from 'node:crypto';
import { generateSync } from 'otplib';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { configureHttp, finalizeHttp } from '../../src/config/http.js';
import { AuthCryptoService } from '../../src/auth/auth-crypto.service.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { truncateAll } from './helpers.js';

const ORIGIN = 'http://localhost:5173';
const SETUP_TOKEN = 'test-setup-token-test-setup-token-123';
const EMAIL = 'Owner@Example.com'; // mixed case on purpose: it is normalised
const PASSWORD = 'correct horse battery staple';
const STEP_MS = 30_000;

describe('Authentication flow on the real database', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let secret = '';
  let recoveryCodes: string[] = [];
  let agent: ReturnType<typeof request.agent>;
  let csrfToken = '';
  let sessionToken = '';

  /** The server and the test read the same fake clock, so TOTP steps are deterministic. */
  let now = 0;
  const setClock = (ms: number) => {
    now = ms;
    vi.setSystemTime(now);
  };
  const advanceSteps = (steps: number) => setClock(now + steps * STEP_MS);
  const code = () => generateSync({ secret, epoch: Math.floor(now / 1000) });

  const post = (path: string, body: object, extra: Record<string, string> = {}) =>
    request(app.getHttpServer()).post(path).set('Origin', ORIGIN).set(extra).send(body);

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    configureHttp(app, { appOrigin: ORIGIN });
    await app.init();
    finalizeHttp(app);
    prisma = app.get(PrismaService);
    await truncateAll(prisma);

    vi.useFakeTimers({ toFake: ['Date'] });
    // Start at the beginning of a 30-second step.
    setClock(Math.floor(Date.now() / STEP_MS) * STEP_MS + 1000);
  });

  afterAll(async () => {
    vi.useRealTimers();
    await app.close();
  });

  describe('registration', () => {
    const body = { email: EMAIL, password: PASSWORD, setupToken: SETUP_TOKEN };

    it('refuses a wrong setup token', async () => {
      const res = await post('/api/auth/register', { ...body, setupToken: 'x'.repeat(40) });
      expect(res.status).toBe(403);
      expect(await prisma.appUser.count()).toBe(0);
    });

    it('rejects weak passwords', async () => {
      const short = await post('/api/auth/register', { ...body, password: 'short' });
      expect(short.status).toBe(400);
      const common = await post('/api/auth/register', { ...body, password: 'password1234' });
      expect(common.status).toBe(400);
    });

    it('replaces an account that never confirmed TOTP', async () => {
      await post('/api/auth/register', { ...body, email: 'abandoned@example.com' }).expect(201);
      const res = await post('/api/auth/register', body).expect(201);
      secret = res.body.secret;

      const users = await prisma.appUser.findMany();
      expect(users.map((u) => u.email)).toEqual(['owner@example.com']);
      expect(res.body.qrCodeDataUrl).toMatch(/^data:image\/png;base64,/);
      expect(res.body.otpauthUri).toContain('otpauth://totp/');
    });

    it('stores an Argon2id hash and an encrypted TOTP secret, never the plain values', async () => {
      const user = await prisma.appUser.findFirstOrThrow({ include: { totpSettings: true } });
      expect(user.passwordHash).toMatch(/^\$argon2id\$/);
      expect(user.passwordHash).not.toContain(PASSWORD);
      expect(user.totpSettings?.encryptedSecret.startsWith('v1.')).toBe(true);
      expect(user.totpSettings?.encryptedSecret).not.toContain(secret);
      expect(user.totpSettings?.isEnabled).toBe(false);
    });

    it('cannot log in before TOTP is confirmed', async () => {
      await post('/api/auth/login', { email: EMAIL, password: PASSWORD, totpCode: code() }).expect(401);
    });
  });

  describe('TOTP confirmation', () => {
    it('rejects a wrong code', async () => {
      advanceSteps(0);
      const wrong = String((Number(code()) + 1) % 1_000_000).padStart(6, '0');
      await post('/api/auth/totp/confirm', { email: EMAIL, password: PASSWORD, totpCode: wrong }).expect(401);
    });

    it('accepts the first code, returns 10 recovery codes once and signs in', async () => {
      agent = request.agent(app.getHttpServer());
      const res = await agent
        .post('/api/auth/totp/confirm')
        .set('Origin', ORIGIN)
        .send({ email: EMAIL, password: PASSWORD, totpCode: code() })
        .expect(201);

      recoveryCodes = res.body.recoveryCodes;
      csrfToken = res.body.csrfToken;
      expect(recoveryCodes).toHaveLength(10);
      sessionToken = /^sid=([^;]+)/.exec(String(res.headers['set-cookie']?.[0]))?.[1] ?? '';
      expect(sessionToken).not.toBe('');
      expect(res.headers['set-cookie']?.[0]).toMatch(/HttpOnly/i);
      expect(res.headers['set-cookie']?.[0]).toMatch(/SameSite=Lax/i);

      const stored = await prisma.totpRecoveryCode.findMany();
      expect(stored).toHaveLength(10);
      for (const row of stored) expect(recoveryCodes).not.toContain(row.codeHash);
      expect((await prisma.userTotpSettings.findFirstOrThrow()).isEnabled).toBe(true);
    });
  });

  describe('session, CSRF and logout', () => {
    it('stores only the hash of the session token', async () => {
      const sessions = await prisma.authSession.findMany();
      expect(sessions).toHaveLength(1);
      expect(sessions[0]?.tokenHash).toBe(createHash('sha256').update(sessionToken).digest('hex'));
      expect(sessions[0]?.tokenHash).not.toBe(sessionToken);
    });

    it('answers GET /auth/session for a signed-in agent and 401 otherwise', async () => {
      const res = await agent.get('/api/auth/session').expect(200);
      expect(res.body.user.email).toBe('owner@example.com');
      expect(res.body.csrfToken).toBe(csrfToken);
      await request(app.getHttpServer()).get('/api/auth/session').expect(401);
    });

    it('blocks state-changing requests without the CSRF token or from a foreign origin', async () => {
      await agent.post('/api/auth/logout').set('Origin', ORIGIN).expect(403);
      await agent
        .post('/api/auth/logout')
        .set('Origin', 'https://evil.example')
        .set('X-CSRF-Token', csrfToken)
        .expect(403);
      await agent.get('/api/auth/session').expect(200); // still signed in
    });

    it('logs out and the old cookie stops working', async () => {
      await agent.post('/api/auth/logout').set('Origin', ORIGIN).set('X-CSRF-Token', csrfToken).expect(204);
      await agent.get('/api/auth/session').expect(401);
      expect(await prisma.authSession.count()).toBe(0);
    });
  });

  describe('login', () => {
    it('refuses to reuse a TOTP code that was already accepted (replay)', async () => {
      // The confirmation consumed the code of this step.
      await post('/api/auth/login', { email: EMAIL, password: PASSWORD, totpCode: code() }).expect(401);
    });

    it('signs in with password + a fresh TOTP code', async () => {
      advanceSteps(1);
      agent = request.agent(app.getHttpServer());
      const res = await agent
        .post('/api/auth/login')
        .set('Origin', ORIGIN)
        .send({ email: 'OWNER@example.com ', password: PASSWORD, totpCode: code() })
        .expect(200);
      csrfToken = res.body.csrfToken;
      await agent.get('/api/auth/session').expect(200);
    });

    it('gives the same error for a wrong password and an unknown email', async () => {
      const wrongPassword = await post('/api/auth/login', {
        email: EMAIL,
        password: 'a different password!',
        totpCode: code(),
      });
      const unknown = await post('/api/auth/login', {
        email: 'nobody@example.com',
        password: PASSWORD,
        totpCode: code(),
      });
      expect(wrongPassword.status).toBe(401);
      expect(unknown.status).toBe(401);
      expect(wrongPassword.body.message).toBe(unknown.body.message);
    });

    it('accepts a recovery code once', async () => {
      const first = await post('/api/auth/login', {
        email: EMAIL,
        password: PASSWORD,
        recoveryCode: recoveryCodes[0]?.toLowerCase().replace(/-/g, ' '),
      }).expect(200);
      expect(first.body.recoveryCodesRemaining).toBe(9);

      await post('/api/auth/login', {
        email: EMAIL,
        password: PASSWORD,
        recoveryCode: recoveryCodes[0],
      }).expect(401);
    });

    it('regenerates recovery codes only with a fresh TOTP code, invalidating the old ones', async () => {
      await agent
        .post('/api/auth/recovery-codes/regenerate')
        .set('Origin', ORIGIN)
        .set('X-CSRF-Token', csrfToken)
        .send({ totpCode: '000000' })
        .expect(403);

      advanceSteps(1);
      const res = await agent
        .post('/api/auth/recovery-codes/regenerate')
        .set('Origin', ORIGIN)
        .set('X-CSRF-Token', csrfToken)
        .send({ totpCode: code() })
        .expect(200);
      expect(res.body.recoveryCodes).toHaveLength(10);

      await post('/api/auth/login', {
        email: EMAIL,
        password: PASSWORD,
        recoveryCode: recoveryCodes[1],
      }).expect(401);
    });
  });

  describe('lockout (3 failures -> 3 hours)', () => {
    it('locks an unknown email exactly like a real one', async () => {
      const attempt = () =>
        post('/api/auth/login', { email: 'ghost@example.com', password: PASSWORD, totpCode: '123456' });
      expect((await attempt()).status).toBe(401);
      expect((await attempt()).status).toBe(401);
      expect((await attempt()).status).toBe(401);
      const blocked = await attempt();
      expect(blocked.status).toBe(429);
      expect(blocked.body.message).toMatch(/Try again in about \d+ minutes?/);
    });

    it('locks the real account after 3 wrong codes, even for correct credentials', async () => {
      // A successful login first: earlier tests left one failure on the counter.
      advanceSteps(1);
      await post('/api/auth/login', { email: EMAIL, password: PASSWORD, totpCode: code() }).expect(200);
      advanceSteps(1);
      for (let i = 0; i < 3; i++) {
        await post('/api/auth/login', { email: EMAIL, password: PASSWORD, totpCode: '000000' }).expect(401);
      }
      await post('/api/auth/login', { email: EMAIL, password: PASSWORD, totpCode: code() }).expect(429);
    });

    it('survives a restart because it lives in the database', async () => {
      expect(await prisma.authLockout.count({ where: { lockedUntil: { not: null } } })).toBeGreaterThan(0);
    });

    it('lets the user in again after 3 hours and resets the counter', async () => {
      setClock(now + 3 * 60 * 60 * 1000 + STEP_MS * 2);
      await post('/api/auth/login', { email: EMAIL, password: PASSWORD, totpCode: code() }).expect(200);
      const hash = app.get(AuthCryptoService).identifierHash('owner@example.com');
      expect(await prisma.authLockout.count({ where: { identifierHash: hash } })).toBe(0);
    });

    it('lets only 3 of 5 simultaneous guesses be evaluated', async () => {
      // Five simultaneous wrong guesses for one email: only 3 may be evaluated.
      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          post('/api/auth/login', { email: 'race@example.com', password: PASSWORD, totpCode: '111111' }),
        ),
      );
      const statuses = results.map((r) => r.status).sort((a, b) => a - b);
      expect(statuses.filter((s) => s === 401)).toHaveLength(3);
      expect(statuses.filter((s) => s === 429)).toHaveLength(2);
    });
  });

  describe('registration after setup, audit trail, session timeouts', () => {
    it('is closed once TOTP is confirmed', async () => {
      await post('/api/auth/register', {
        email: 'second@example.com',
        password: PASSWORD,
        setupToken: SETUP_TOKEN,
      }).expect(403);
      expect(await prisma.appUser.count()).toBe(1);
    });

    it('wrote audit events that never contain the email, password or codes', async () => {
      const events = await prisma.securityAuditEvent.findMany();
      const types = new Set(events.map((e) => e.type));
      for (const type of [
        'USER_REGISTERED',
        'TOTP_ENABLED',
        'RECOVERY_CODES_GENERATED',
        'LOGIN_SUCCESS',
        'LOGIN_FAILED',
        'TOTP_VERIFICATION_FAILED',
        'RECOVERY_CODE_USED',
        'RECOVERY_CODE_FAILED',
        'LOGIN_BLOCKED',
        'ACCOUNT_LOCKED',
        'LOGOUT',
      ] as const) {
        expect(types, type).toContain(type);
      }
      const dump = JSON.stringify(events).toLowerCase();
      expect(dump).not.toContain('example.com');
      expect(dump).not.toContain(PASSWORD);
      expect(dump).not.toContain(secret.toLowerCase());
    });

    it('expires a session after 14 idle days and after 30 days absolute', async () => {
      const fresh = request.agent(app.getHttpServer());
      advanceSteps(1);
      await fresh
        .post('/api/auth/login')
        .set('Origin', ORIGIN)
        .send({ email: EMAIL, password: PASSWORD, totpCode: code() })
        .expect(200);
      await fresh.get('/api/auth/session').expect(200);

      setClock(now + 13 * 24 * 60 * 60 * 1000);
      await fresh.get('/api/auth/session').expect(200); // touched: idle clock restarts
      setClock(now + 15 * 24 * 60 * 60 * 1000);
      await fresh.get('/api/auth/session').expect(401); // idle for 15 days
    });

    it('ends a session 30 days after login even when it is used every day', async () => {
      const busy = request.agent(app.getHttpServer());
      advanceSteps(1);
      await busy
        .post('/api/auth/login')
        .set('Origin', ORIGIN)
        .send({ email: EMAIL, password: PASSWORD, totpCode: code() })
        .expect(200);
      for (const _ of [1, 2, 3]) {
        setClock(now + 9 * 24 * 60 * 60 * 1000);
        await busy.get('/api/auth/session').expect(200);
      }
      setClock(now + 9 * 24 * 60 * 60 * 1000); // day 36 > 30
      await busy.get('/api/auth/session').expect(401);
    });
  });
});
