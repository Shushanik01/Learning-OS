import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { AuthGuard } from '../../src/auth/auth.guard.js';
import { configureHttp, finalizeHttp } from '../../src/config/http.js';
import { dbViolationOf } from '../../src/common/db-errors.js';
import { Prisma } from '../../src/generated/prisma/client.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { SESSION_CLOCK } from '../../src/sessions/session-clock.js';
import { isOneOpenViolation, isOverlapViolation } from '../../src/sessions/sessions.errors.js';
import { errorOf, truncateAll } from './helpers.js';

const MISSING_ID = '00000000-0000-4000-8000-000000000000';

/** A moment on one fixed day, so the tests read like a timetable. */
const T = (hhmm: string) => new Date(`2026-03-02T${hhmm}:00Z`);
const iso = (hhmm: string) => T(hhmm).toISOString();

/** The clock the service uses. The tests decide what time it is. */
const clock = {
  current: T('08:00'),
  now() {
    return new Date(this.current);
  },
  set(hhmm: string) {
    this.current = T(hhmm);
  },
  /** For tests that need milliseconds. */
  setExact(isoText: string) {
    this.current = new Date(isoText);
  },
};

describe('Learning sessions on the real database', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let directionId: string;
  let otherDirectionId: string;

  const api = () => request(app.getHttpServer());
  const base = '/api/learning-sessions';

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
      // These tests are about sessions, not about signing in.
      .overrideProvider(AuthGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(SESSION_CLOCK)
      .useValue(clock)
      .compile();
    app = moduleFixture.createNestApplication();
    configureHttp(app, { appOrigin: undefined });
    await app.init();
    finalizeHttp(app);
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await truncateAll(prisma);
    clock.set('08:00');
    directionId = (await prisma.learningDirection.create({ data: { name: 'System Design', color: '#112233' } })).id;
    otherDirectionId = (await prisma.learningDirection.create({ data: { name: 'Mathematics' } })).id;
  });

  // ---------------------------------------------------------------- helpers

  const topicIn = async (dir: string, name = 'Topic') =>
    (await prisma.topic.create({ data: { directionId: dir, name } })).id;

  /** A session straight into the table, bypassing the service (for constraint tests). */
  const rawManual = (
    startHm: string,
    endHm: string,
    extra: Partial<Prisma.LearningSessionUncheckedCreateInput> = {},
  ) => {
    const startedAt = T(startHm);
    const endedAt = T(endHm);
    return prisma.learningSession.create({
      data: {
        directionId,
        sessionType: 'MANUAL',
        startedAt,
        endedAt,
        durationSeconds: (endedAt.getTime() - startedAt.getTime()) / 1000,
        ...extra,
      },
    });
  };

  const rawOpen = (startHm: string) =>
    prisma.learningSession.create({ data: { directionId, sessionType: 'TIMER', startedAt: T(startHm) } });

  const start = (body: Record<string, unknown> = {}) => api().post(`${base}/start`).send({ directionId, ...body });
  const manual = (startHm: string, durationMinutes: number, body: Record<string, unknown> = {}) =>
    api().post(base).send({ directionId, startedAt: iso(startHm), durationMinutes, ...body });
  const active = async () => (await api().get(`${base}/active`).expect(200)).body;
  const activity = (actionType: string) => prisma.activityLog.findMany({ where: { actionType } });

  // ------------------------------------------------------------ constraints

  describe('database constraints', () => {
    it('allows only one open session, and the error is recognisable', async () => {
      await rawOpen('09:00');

      const error = await errorOf(rawOpen('10:00'));

      // Prisma 7 + pg adapter: a unique violation is the known code P2002 and names the index.
      expect(error).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
      expect((error as Prisma.PrismaClientKnownRequestError).code).toBe('P2002');
      expect(dbViolationOf(error)).toEqual({ sqlState: '23505', constraint: 'learning_sessions_one_open_key' });
      expect(isOneOpenViolation(error)).toBe(true);
    });

    it('lets a new open session start after the previous one was closed', async () => {
      const first = await rawOpen('09:00');
      await prisma.learningSession.update({
        where: { id: first.id },
        data: { endedAt: T('09:30'), durationSeconds: 1800 },
      });
      await rawOpen('10:00');
    });

    it('refuses overlapping sessions with SQLSTATE 23P01, which Prisma reports as P2039', async () => {
      await rawManual('10:00', '11:00');

      const error = await errorOf(rawManual('10:30', '11:30'));

      // Prisma 7 + pg adapter: the exclusion violation has no code of its own; the SQLSTATE
      // and the constraint name are inside meta.driverAdapterError.cause.
      expect(error).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
      expect((error as Prisma.PrismaClientKnownRequestError).code).toBe('P2039');
      expect(dbViolationOf(error)).toEqual({ sqlState: '23P01', constraint: 'learning_sessions_no_overlap_excl' });
      expect(isOverlapViolation(error)).toBe(true);
    });

    it('reports the same violation as P2010 when it comes from raw SQL', async () => {
      await rawManual('10:00', '11:00');
      const open = await rawOpen('12:00');

      const error = await errorOf(
        prisma.$executeRaw`UPDATE learning_sessions SET started_at = ${T('10:30')} WHERE id = ${open.id}::uuid`,
      );

      expect((error as Prisma.PrismaClientKnownRequestError).code).toBe('P2010');
      expect(isOverlapViolation(error)).toBe(true);
    });

    it('also refuses overlap inside a transaction', async () => {
      await rawManual('10:00', '11:00');
      const error = await errorOf(
        prisma.$transaction(async (tx) => {
          await tx.learningSession.create({
            data: {
              directionId,
              sessionType: 'MANUAL',
              startedAt: T('10:59'),
              endedAt: T('11:30'),
              durationSeconds: 1860,
            },
          });
        }),
      );
      expect(isOverlapViolation(error)).toBe(true);
    });

    it('allows sessions that only touch: one ends exactly when the next starts', async () => {
      await rawManual('10:00', '11:00');
      await rawManual('11:00', '12:00');
      await rawManual('09:00', '10:00');
    });

    it('treats an open session as covering everything after its start', async () => {
      await rawOpen('10:00');

      expect(isOverlapViolation(await errorOf(rawManual('12:00', '13:00')))).toBe(true);
      expect(isOverlapViolation(await errorOf(rawManual('09:30', '10:30')))).toBe(true);
      await rawManual('09:00', '10:00'); // ends exactly at the start: fine
    });

    it('checks the end and the duration', async () => {
      const make = (data: Partial<Prisma.LearningSessionUncheckedCreateInput>) =>
        errorOf(
          prisma.learningSession.create({
            data: { directionId, sessionType: 'TIMER', startedAt: T('10:00'), ...data },
          }),
        );

      // PostgreSQL reports the first failing CHECK in alphabetical order, and an end before
      // the start also breaks the duration rule, so either name may come back here.
      expect(String(await make({ endedAt: T('09:00'), durationSeconds: 0 }))).toMatch(
        /learning_sessions_(ended_after_started|duration)_check/,
      );
      expect(String(await make({ endedAt: T('11:00'), durationSeconds: 3601 }))).toMatch(
        /learning_sessions_duration_check/,
      );
      expect(String(await make({ endedAt: T('11:00'), durationSeconds: -1 }))).toMatch(
        /learning_sessions_duration_check/,
      );
      expect(String(await make({ endedAt: T('11:00') }))).toMatch(/learning_sessions_duration_check/);
      expect(String(await make({ durationSeconds: 60 }))).toMatch(/learning_sessions_duration_check/);
      // Active time may be shorter than the span (pauses) or zero.
      expect(await make({ endedAt: T('11:00'), durationSeconds: 3000 })).toBeUndefined();
    });

    it('keeps the MANUAL shape: ended, positive, exactly end minus start', async () => {
      const make = (data: Partial<Prisma.LearningSessionUncheckedCreateInput>) =>
        errorOf(
          prisma.learningSession.create({
            data: { directionId, sessionType: 'MANUAL', startedAt: T('10:00'), ...data },
          }),
        );

      expect(String(await make({}))).toMatch(/learning_sessions_(manual_shape|duration)_check/);
      expect(String(await make({ endedAt: T('11:00'), durationSeconds: 3000 }))).toMatch(
        /learning_sessions_manual_shape_check/,
      );
      expect(String(await make({ endedAt: T('10:00'), durationSeconds: 0 }))).toMatch(
        /learning_sessions_manual_shape_check/,
      );
      expect(await make({ endedAt: T('11:00'), durationSeconds: 3600 })).toBeUndefined();
    });

    it('checks pauses: resumed not before paused, one open pause per session', async () => {
      const session = await rawOpen('10:00');

      const backwards = await errorOf(
        prisma.learningSessionPause.create({
          data: { sessionId: session.id, pausedAt: T('10:10'), resumedAt: T('10:05') },
        }),
      );
      expect(String(backwards)).toMatch(/learning_session_pauses_resumed_after_paused_check/);

      await prisma.learningSessionPause.create({ data: { sessionId: session.id, pausedAt: T('10:10') } });
      const second = await errorOf(
        prisma.learningSessionPause.create({ data: { sessionId: session.id, pausedAt: T('10:20') } }),
      );
      expect(dbViolationOf(second)?.constraint).toBe('learning_session_pauses_one_open_key');
    });

    it('keeps the topic in the session direction and refuses to delete used rows', async () => {
      const topic = await topicIn(otherDirectionId);
      const wrongTopic = await errorOf(
        prisma.learningSession.create({
          data: { directionId, topicId: topic, sessionType: 'TIMER', startedAt: T('10:00') },
        }),
      );
      expect((wrongTopic as Prisma.PrismaClientKnownRequestError).code).toBe('P2003');

      // A direction without topics, so the sessions are the only thing that holds it.
      const lonely = (await prisma.learningDirection.create({ data: { name: 'Lonely' } })).id;
      await rawManual('08:00', '09:00', { directionId: lonely });
      await rawManual('10:00', '11:00', { directionId: otherDirectionId, topicId: topic });
      // RESTRICT: a direction or topic that has sessions cannot be deleted behind the service's back.
      const directionError = await errorOf(prisma.learningDirection.delete({ where: { id: lonely } }));
      expect((directionError as Prisma.PrismaClientKnownRequestError).code).toBe('P2003');
      expect(dbViolationOf(directionError)?.constraint ?? '').toMatch(/^learning_sessions/);
      const topicError = await errorOf(prisma.topic.delete({ where: { id: topic } }));
      expect((topicError as Prisma.PrismaClientKnownRequestError).code).toBe('P2003');
    });

    it('deletes the pauses together with their session', async () => {
      const session = await rawOpen('10:00');
      await prisma.learningSessionPause.create({ data: { sessionId: session.id, pausedAt: T('10:10') } });
      await prisma.learningSession.delete({ where: { id: session.id } });
      expect(await prisma.learningSessionPause.count()).toBe(0);
    });
  });

  // ------------------------------------------------------------ timer flow

  describe('start, pause, resume, stop', () => {
    it('runs the whole flow and computes the active time without the pauses', async () => {
      const topic = await topicIn(directionId, 'Caching');

      clock.set('10:00');
      const started = await start({ topicId: topic, title: '  Cache study ', notes: 'chapter 5' }).expect(201);
      expect(started.body).toMatchObject({
        type: 'TIMER',
        state: 'RUNNING',
        title: 'Cache study',
        notes: 'chapter 5',
        startedAt: iso('10:00'),
        endedAt: null,
        durationSeconds: null,
        pauses: [],
        direction: { id: directionId, name: 'System Design', slug: null, color: '#112233' },
        topic: { id: topic, name: 'Caching', directionId },
      });
      const id = started.body.id as string;

      let current = await active();
      expect(current.session.id).toBe(id);
      expect(current.serverTime).toBe(iso('10:00'));

      clock.set('10:20');
      const paused = await api().post(`${base}/${id}/pause`).expect(200);
      expect(paused.body).toMatchObject({ state: 'PAUSED', pauses: [{ pausedAt: iso('10:20'), resumedAt: null }] });
      expect((await active()).session.state).toBe('PAUSED');

      clock.set('10:30');
      const resumed = await api().post(`${base}/${id}/resume`).expect(200);
      expect(resumed.body).toMatchObject({
        state: 'RUNNING',
        pauses: [{ pausedAt: iso('10:20'), resumedAt: iso('10:30') }],
      });

      clock.set('10:45');
      await api().post(`${base}/${id}/pause`).expect(200);
      clock.set('10:50');
      await api().post(`${base}/${id}/resume`).expect(200);

      clock.set('11:10');
      const stopped = await api().post(`${base}/${id}/stop`).expect(200);
      // 70 min - 10 min - 5 min of pauses = 55 min
      expect(stopped.body).toMatchObject({
        state: 'COMPLETED',
        endedAt: iso('11:10'),
        durationSeconds: 55 * 60,
        pauses: [
          { pausedAt: iso('10:20'), resumedAt: iso('10:30') },
          { pausedAt: iso('10:45'), resumedAt: iso('10:50') },
        ],
      });

      current = await active();
      expect(current.session).toBeNull();
      expect((await api().get(`${base}/${id}`).expect(200)).body.state).toBe('COMPLETED');
    });

    it('stops a paused session: the open pause ends at the stop', async () => {
      clock.set('10:00');
      const id = (await start().expect(201)).body.id as string;
      clock.set('10:30');
      await api().post(`${base}/${id}/pause`).expect(200);
      clock.set('11:00');

      const stopped = await api().post(`${base}/${id}/stop`).expect(200);

      expect(stopped.body.durationSeconds).toBe(30 * 60);
      expect(stopped.body.pauses).toEqual([{ pausedAt: iso('10:30'), resumedAt: iso('11:00') }]);
    });

    it('stops at an earlier time and drops what came after it', async () => {
      clock.set('10:00');
      const id = (await start().expect(201)).body.id as string;
      clock.set('10:10');
      await api().post(`${base}/${id}/pause`).expect(200);
      clock.set('10:20');
      await api().post(`${base}/${id}/resume`).expect(200);
      clock.set('10:40');
      await api().post(`${base}/${id}/pause`).expect(200);
      clock.set('10:50');
      await api().post(`${base}/${id}/resume`).expect(200);
      clock.set('11:30'); // forgotten timer: now it is much later
      await api().post(`${base}/${id}/pause`).expect(200);

      // "I actually stopped at 10:45": the 10:10-10:20 pause stays, the 10:40-10:50 pause is
      // closed at 10:45, and the pause that began at 11:30 never happened.
      const stopped = await api().post(`${base}/${id}/stop`).send({ endedAt: iso('10:45') }).expect(200);

      expect(stopped.body.endedAt).toBe(iso('10:45'));
      expect(stopped.body.durationSeconds).toBe((45 - 10 - 5) * 60);
      expect(stopped.body.pauses).toEqual([
        { pausedAt: iso('10:10'), resumedAt: iso('10:20') },
        { pausedAt: iso('10:40'), resumedAt: iso('10:45') },
      ]);
      expect(await prisma.learningSessionPause.count()).toBe(2);
    });

    it('rounds a sub-second session down to zero seconds without breaking the CHECK', async () => {
      clock.setExact('2026-03-02T10:00:00.700Z');
      const id = (await start().expect(201)).body.id as string;
      clock.setExact('2026-03-02T10:00:01.300Z');

      const stopped = await api().post(`${base}/${id}/stop`).expect(200);

      expect(stopped.body).toMatchObject({
        startedAt: '2026-03-02T10:00:00.700Z',
        endedAt: '2026-03-02T10:00:01.300Z',
        durationSeconds: 0,
      });
      const row = await prisma.learningSession.findUniqueOrThrow({ where: { id } });
      expect(Number(row.durationSeconds)).toBe(0);
    });

    it('moves updatedAt when a session is paused and resumed', async () => {
      clock.set('10:00');
      const id = (await start().expect(201)).body.id as string;
      clock.set('10:10');
      const paused = await api().post(`${base}/${id}/pause`).expect(200);
      expect(paused.body.updatedAt).toBe(iso('10:10'));
      clock.set('10:20');
      const resumed = await api().post(`${base}/${id}/resume`).expect(200);
      expect(resumed.body.updatedAt).toBe(iso('10:20'));
    });

    it('stops exactly at the start with zero active time', async () => {
      clock.set('10:00');
      const id = (await start().expect(201)).body.id as string;
      clock.set('10:30');
      const stopped = await api().post(`${base}/${id}/stop`).send({ endedAt: iso('10:00') }).expect(200);
      expect(stopped.body.durationSeconds).toBe(0);
    });

    it('refuses an end before the start or after now', async () => {
      clock.set('10:00');
      const id = (await start().expect(201)).body.id as string;
      clock.set('10:30');

      for (const endedAt of [iso('09:59'), iso('10:31')]) {
        const res = await api().post(`${base}/${id}/stop`).send({ endedAt }).expect(400);
        expect(res.body).toMatchObject({
          code: 'INVALID_END_TIME',
          message: 'The end time must be between the session start and now.',
        });
      }
      expect((await active()).session.id).toBe(id); // still open
    });

    it('answers 409 for actions the state does not allow', async () => {
      clock.set('10:00');
      const id = (await start().expect(201)).body.id as string;

      const resumeRunning = await api().post(`${base}/${id}/resume`).expect(409);
      expect(resumeRunning.body).toMatchObject({
        code: 'SESSION_NOT_PAUSED',
        message: 'Only a paused session can be resumed.',
      });

      await api().post(`${base}/${id}/pause`).expect(200);
      const pauseAgain = await api().post(`${base}/${id}/pause`).expect(409);
      expect(pauseAgain.body).toMatchObject({
        code: 'SESSION_NOT_RUNNING',
        message: 'Only a running session can be paused.',
      });

      clock.set('10:10');
      await api().post(`${base}/${id}/stop`).expect(200);

      expect((await api().post(`${base}/${id}/stop`).expect(409)).body.code).toBe('SESSION_ALREADY_COMPLETED');
      expect((await api().post(`${base}/${id}/pause`).expect(409)).body.code).toBe('SESSION_NOT_RUNNING');
      expect((await api().post(`${base}/${id}/resume`).expect(409)).body.code).toBe('SESSION_NOT_PAUSED');
    });

    it('answers 404 for a session that does not exist', async () => {
      for (const path of ['pause', 'resume', 'stop']) {
        await api().post(`${base}/${MISSING_ID}/${path}`).expect(404);
      }
      await api().get(`${base}/${MISSING_ID}`).expect(404);
      await api().patch(`${base}/${MISSING_ID}`).send({ title: 'x' }).expect(404);
      await api().delete(`${base}/${MISSING_ID}`).expect(404);
    });

    it('serves /active as the active route, not as an id', async () => {
      expect(await active()).toEqual({ session: null, serverTime: iso('08:00') });
    });
  });

  describe('starting', () => {
    it('refuses a second session while one is open', async () => {
      clock.set('10:00');
      await start().expect(201);
      const second = await start().expect(409);
      expect(second.body).toMatchObject({
        code: 'SESSION_ALREADY_ACTIVE',
        message: 'A learning session is already running. Stop it before starting a new one.',
      });
    });

    it('allows a new session once the previous one is stopped, even at the same moment', async () => {
      clock.set('10:00');
      const id = (await start().expect(201)).body.id as string;
      clock.set('10:30');
      await api().post(`${base}/${id}/stop`).expect(200);
      await start().expect(201); // starts exactly when the other ended: touching is fine
    });

    it('answers 404 for an unknown direction, and for a topic that is missing or in another direction', async () => {
      await api().post(`${base}/start`).send({ directionId: MISSING_ID }).expect(404);
      await start({ topicId: MISSING_ID }).expect(404);
      await start({ topicId: await topicIn(otherDirectionId) }).expect(404);
      expect(await prisma.learningSession.count()).toBe(0);
    });

    it('lets exactly one of several simultaneous starts win', async () => {
      clock.set('10:00');

      const results = await Promise.all(Array.from({ length: 5 }, () => start()));

      expect(results.map((res) => res.status).sort((a, b) => a - b)).toEqual([201, 409, 409, 409, 409]);
      for (const res of results.filter((r) => r.status === 409)) {
        expect(res.body).toMatchObject({ code: 'SESSION_ALREADY_ACTIVE' });
      }
      expect(await prisma.learningSession.count({ where: { endedAt: null } })).toBe(1);
    });
  });

  // --------------------------------------------------------------- concurrency

  describe('concurrent changes of one session', () => {
    it('answers one 200 and one 409 for a double-clicked Stop', async () => {
      clock.set('10:00');
      const id = (await start().expect(201)).body.id as string;
      clock.set('10:30');

      const results = await Promise.all([api().post(`${base}/${id}/stop`), api().post(`${base}/${id}/stop`)]);

      expect(results.map((res) => res.status).sort((a, b) => a - b)).toEqual([200, 409]);
      expect(results.find((res) => res.status === 409)?.body.code).toBe('SESSION_ALREADY_COMPLETED');
      expect(await activity('SESSION_COMPLETED')).toHaveLength(1);
    });

    it('keeps the session consistent when Stop and Pause arrive together', async () => {
      clock.set('10:00');
      const id = (await start().expect(201)).body.id as string;
      clock.set('10:30');

      const [stop, pause] = await Promise.all([api().post(`${base}/${id}/stop`), api().post(`${base}/${id}/pause`)]);

      expect(stop.status).toBe(200);
      // Either the pause came first (and Stop removed it: it began at the end time) or Stop
      // won and the pause is refused. Never a half-stopped session.
      expect([200, 409]).toContain(pause.status);
      if (pause.status === 409) expect(pause.body.code).toBe('SESSION_NOT_RUNNING');

      const session = await prisma.learningSession.findUniqueOrThrow({ where: { id }, include: { pauses: true } });
      expect(session.endedAt).toEqual(T('10:30'));
      expect(session.pauses.every((p) => p.resumedAt !== null)).toBe(true);
      expect(Number(session.durationSeconds)).toBe(1800);
    });

    it.each(['detach the topic the edit points to', 'change away from the topic being deleted'])(
      'never answers 500 when an edit races a topic delete: %s',
      async (scenario) => {
        clock.set('13:00');
        for (let round = 0; round < 6; round++) {
          await truncateAll(prisma);
          directionId = (await prisma.learningDirection.create({ data: { name: 'Race' } })).id;
          const doomed = await topicIn(directionId, 'Doomed');
          const other = await topicIn(directionId, 'Other');
          const startsOn = scenario.startsWith('detach') ? other : doomed;
          const id = (await manual('10:00', 30, { topicId: startsOn }).expect(201)).body.id as string;
          // First scenario: the edit moves the session TO the topic that is being deleted.
          // Second: the session is ON the doomed topic and the edit moves it elsewhere.
          const target = scenario.startsWith('detach') ? doomed : other;

          const [edit, del] = await Promise.all([
            api().patch(`${base}/${id}`).send({ topicId: target }),
            api().delete(`/api/topics/${doomed}`),
          ]);

          expect(edit.status).toBeLessThan(500);
          expect(del.status).toBeLessThan(500);
          expect([200, 404, 409]).toContain(edit.status);
          expect([204, 409]).toContain(del.status);
          // Consistent end state: the session still exists, and its topic is either gone (null)
          // or a topic that still exists (the foreign key guarantees no dangling reference).
          const row = await prisma.learningSession.findUniqueOrThrow({ where: { id } });
          if (del.status === 204) {
            expect(await prisma.topic.findUnique({ where: { id: doomed } })).toBeNull();
            expect(row.topicId === null || row.topicId === other).toBe(true);
          } else {
            expect(await prisma.topic.findUnique({ where: { id: doomed } })).not.toBeNull();
          }
        }
      },
    );

    it('lets one of two overlapping manual sessions in', async () => {
      clock.set('13:00');

      const results = await Promise.all([manual('10:00', 60), manual('10:30', 60)]);

      expect(results.map((res) => res.status).sort((a, b) => a - b)).toEqual([201, 409]);
      // The loser is told it overlaps; if PostgreSQL resolved the race as a deadlock it is
      // told to try again, and trying again gives the overlap answer.
      const loser = results.find((res) => res.status === 409);
      expect(['SESSION_OVERLAP', 'CONFLICT']).toContain(loser?.body.code);
      expect(await prisma.learningSession.count()).toBe(1);
    });
  });

  // -------------------------------------------------------------- manual sessions

  describe('manual sessions', () => {
    it('logs a session: end and duration come from the start and the minutes', async () => {
      clock.set('13:00');
      const topic = await topicIn(directionId);

      const res = await manual('10:00', 45, { topicId: topic, title: 'Practice', notes: '' }).expect(201);

      expect(res.body).toMatchObject({
        type: 'MANUAL',
        state: 'COMPLETED',
        startedAt: iso('10:00'),
        endedAt: iso('10:45'),
        durationSeconds: 2700,
        pauses: [],
        title: 'Practice',
        notes: null,
        topic: { id: topic },
      });
    });

    it('accepts a session that ends exactly now and refuses one that ends in the future', async () => {
      clock.set('11:00');
      await manual('10:00', 60).expect(201);

      const future = await manual('11:00', 1).expect(400);
      expect(future.body).toMatchObject({
        code: 'INVALID_TIME_RANGE',
        message: 'A logged session must end in the past.',
      });
    });

    it('answers 404 for an unknown direction or a topic of another direction', async () => {
      clock.set('13:00');
      await api().post(base).send({ directionId: MISSING_ID, startedAt: iso('10:00'), durationMinutes: 30 }).expect(404);
      await manual('10:00', 30, { topicId: await topicIn(otherDirectionId) }).expect(404);
    });

    it('refuses overlap with another manual session but allows touching ends', async () => {
      clock.set('13:00');
      await manual('10:00', 60).expect(201);

      for (const [startHm, minutes] of [
        ['10:30', 60],
        ['09:30', 60],
        ['10:15', 15],
        ['09:00', 180],
      ] as const) {
        const res = await manual(startHm, minutes).expect(409);
        expect(res.body).toMatchObject({
          code: 'SESSION_OVERLAP',
          message: 'This time overlaps another learning session.',
        });
      }
      await manual('11:00', 30).expect(201); // starts when the first ends
      await manual('09:00', 60).expect(201); // ends when the first starts
    });

    it('refuses overlap with the running timer, and allows time before it started', async () => {
      clock.set('10:00');
      await start().expect(201);
      clock.set('12:00');

      const during = await manual('11:00', 30).expect(409);
      expect(during.body.code).toBe('SESSION_OVERLAP');
      await manual('09:00', 60).expect(201);
    });

    it('does not leave anything behind after a refused overlap', async () => {
      clock.set('13:00');
      await manual('10:00', 60).expect(201);
      await manual('10:30', 60).expect(409);
      expect(await prisma.learningSession.count()).toBe(1);
      expect(await activity('SESSION_LOGGED')).toHaveLength(1);
    });
  });

  describe('editing', () => {
    it('changes title and notes in any state, including a running timer', async () => {
      clock.set('10:00');
      const id = (await start({ title: 'Old' }).expect(201)).body.id as string;

      const res = await api().patch(`${base}/${id}`).send({ title: ' New ', notes: 'n' }).expect(200);
      expect(res.body).toMatchObject({ title: 'New', notes: 'n', state: 'RUNNING' });

      const cleared = await api().patch(`${base}/${id}`).send({ title: '' }).expect(200);
      expect(cleared.body.title).toBeNull();
      expect(cleared.body.notes).toBe('n');
    });

    it('picks the topic while the timer runs, and clears it with null', async () => {
      clock.set('10:00');
      const topic = await topicIn(directionId);
      const id = (await start().expect(201)).body.id as string;

      const picked = await api().patch(`${base}/${id}`).send({ topicId: topic }).expect(200);
      expect(picked.body.topic).toMatchObject({ id: topic });
      const cleared = await api().patch(`${base}/${id}`).send({ topicId: null }).expect(200);
      expect(cleared.body.topic).toBeNull();
    });

    it('clears the topic when the direction changes and no topic is sent', async () => {
      clock.set('13:00');
      const topic = await topicIn(directionId);
      const id = (await manual('10:00', 30, { topicId: topic }).expect(201)).body.id as string;

      const res = await api().patch(`${base}/${id}`).send({ directionId: otherDirectionId }).expect(200);
      expect(res.body.direction.id).toBe(otherDirectionId);
      expect(res.body.topic).toBeNull();
    });

    it('moves to another direction with one of its topics, and refuses a mismatched pair', async () => {
      clock.set('13:00');
      const id = (await manual('10:00', 30).expect(201)).body.id as string;
      const mathTopic = await topicIn(otherDirectionId, 'Algebra');
      const designTopic = await topicIn(directionId, 'Caching');

      const moved = await api()
        .patch(`${base}/${id}`)
        .send({ directionId: otherDirectionId, topicId: mathTopic })
        .expect(200);
      expect(moved.body).toMatchObject({ direction: { id: otherDirectionId }, topic: { id: mathTopic } });

      await api().patch(`${base}/${id}`).send({ topicId: designTopic }).expect(404);
      await api().patch(`${base}/${id}`).send({ directionId: MISSING_ID }).expect(404);
      await api().patch(`${base}/${id}`).send({ topicId: MISSING_ID }).expect(404);
    });

    it('keeps the topic when only the same direction is sent', async () => {
      clock.set('13:00');
      const topic = await topicIn(directionId);
      const id = (await manual('10:00', 30, { topicId: topic }).expect(201)).body.id as string;
      const res = await api().patch(`${base}/${id}`).send({ directionId }).expect(200);
      expect(res.body.topic).toMatchObject({ id: topic });
    });

    it('refuses to change the times of a timer session', async () => {
      clock.set('10:00');
      const id = (await start().expect(201)).body.id as string;
      clock.set('10:30');
      await api().post(`${base}/${id}/stop`).expect(200);

      for (const body of [{ startedAt: iso('09:00') }, { durationMinutes: 10 }]) {
        const res = await api().patch(`${base}/${id}`).send(body).expect(400);
        expect(res.body).toMatchObject({
          code: 'TIMER_TIMES_LOCKED',
          message: 'The times of a timer session cannot be changed. Delete it and log it by hand instead.',
        });
      }
    });

    it('recomputes a manual session: start alone keeps the duration, minutes alone keep the start', async () => {
      clock.set('15:00');
      const id = (await manual('10:00', 60).expect(201)).body.id as string;

      const later = await api().patch(`${base}/${id}`).send({ startedAt: iso('12:00') }).expect(200);
      expect(later.body).toMatchObject({ startedAt: iso('12:00'), endedAt: iso('13:00'), durationSeconds: 3600 });

      const longer = await api().patch(`${base}/${id}`).send({ durationMinutes: 90 }).expect(200);
      expect(longer.body).toMatchObject({ startedAt: iso('12:00'), endedAt: iso('13:30'), durationSeconds: 5400 });

      const both = await api()
        .patch(`${base}/${id}`)
        .send({ startedAt: iso('09:00'), durationMinutes: 15 })
        .expect(200);
      expect(both.body).toMatchObject({ startedAt: iso('09:00'), endedAt: iso('09:15'), durationSeconds: 900 });
    });

    it('applies the manual rules again: not in the future, no overlap', async () => {
      clock.set('15:00');
      const id = (await manual('10:00', 60).expect(201)).body.id as string;
      await manual('12:00', 60).expect(201);

      const future = await api().patch(`${base}/${id}`).send({ startedAt: iso('14:30') }).expect(400);
      expect(future.body.code).toBe('INVALID_TIME_RANGE');

      const overlap = await api().patch(`${base}/${id}`).send({ durationMinutes: 180 }).expect(409);
      expect(overlap.body.code).toBe('SESSION_OVERLAP');
      // A session does not overlap itself when it is edited in place.
      await api().patch(`${base}/${id}`).send({ durationMinutes: 61 }).expect(200);
    });

    it('rejects an empty body', async () => {
      clock.set('13:00');
      const id = (await manual('10:00', 30).expect(201)).body.id as string;
      await api().patch(`${base}/${id}`).send({}).expect(400);
    });
  });

  describe('deleting', () => {
    it('deletes a completed session with its pauses', async () => {
      clock.set('10:00');
      const id = (await start().expect(201)).body.id as string;
      clock.set('10:10');
      await api().post(`${base}/${id}/pause`).expect(200);
      clock.set('10:20');
      await api().post(`${base}/${id}/stop`).expect(200);

      await api().delete(`${base}/${id}`).expect(204);

      expect(await prisma.learningSession.count()).toBe(0);
      expect(await prisma.learningSessionPause.count()).toBe(0);
    });

    it('discards an open session, so a new one can start', async () => {
      clock.set('10:00');
      const id = (await start().expect(201)).body.id as string;
      await api().delete(`${base}/${id}`).expect(204);
      expect((await active()).session).toBeNull();
      await start().expect(201);
    });
  });

  // ------------------------------------------------------- topics and directions

  describe('topic and direction deletion (decision D5)', () => {
    it('keeps the sessions of a deleted topic and detaches the topic', async () => {
      clock.set('13:00');
      const topic = await topicIn(directionId);
      const logged = (await manual('10:00', 30, { topicId: topic, title: 'Kept' }).expect(201)).body.id as string;
      await api().delete(`/api/topics/${topic}`).expect(204);

      const res = await api().get(`${base}/${logged}`).expect(200);
      expect(res.body).toMatchObject({
        title: 'Kept',
        topic: null,
        durationSeconds: 1800,
        direction: { id: directionId },
      });
    });

    it('detaches the topic of a running session too', async () => {
      clock.set('10:00');
      const topic = await topicIn(directionId);
      const id = (await start({ topicId: topic }).expect(201)).body.id as string;
      await api().delete(`/api/topics/${topic}`).expect(204);
      expect((await api().get(`${base}/${id}`).expect(200)).body).toMatchObject({ topic: null, state: 'RUNNING' });
    });

    it('does not touch the sessions of other topics', async () => {
      clock.set('13:00');
      const kept = await topicIn(directionId, 'Kept');
      const gone = await topicIn(directionId, 'Gone');
      const id = (await manual('10:00', 30, { topicId: kept }).expect(201)).body.id as string;
      await api().delete(`/api/topics/${gone}`).expect(204);
      expect((await api().get(`${base}/${id}`).expect(200)).body.topic).toMatchObject({ id: kept });
    });

    it('refuses to delete a direction that has sessions', async () => {
      clock.set('13:00');
      const id = (await manual('10:00', 30, { directionId: otherDirectionId }).expect(201)).body.id as string;

      const res = await api().delete(`/api/learning-directions/${otherDirectionId}`).expect(409);
      expect(res.body).toMatchObject({ code: 'CONFLICT', message: 'This direction has learning sessions.' });

      await api().delete(`${base}/${id}`).expect(204);
      await api().delete(`/api/learning-directions/${otherDirectionId}`).expect(204);
    });

    it('refuses a direction that has a running session too', async () => {
      clock.set('10:00');
      await start({ directionId: otherDirectionId }).expect(201);
      await api().delete(`/api/learning-directions/${otherDirectionId}`).expect(409);
    });
  });

  // -------------------------------------------------------------------- history

  describe('history list', () => {
    async function seed() {
      clock.set('20:00');
      const topic = await topicIn(directionId);
      await manual('08:00', 30, { topicId: topic }).expect(201); // 1800 s, system design
      await manual('09:00', 60, { directionId: otherDirectionId }).expect(201); // 3600 s, math
      await manual('11:00', 15).expect(201); // 900 s
      await manual('12:00', 45, { directionId: otherDirectionId }).expect(201); // 2700 s
      // A timer session in the afternoon and an open one at the end.
      clock.set('14:00');
      const timer = (await start().expect(201)).body.id as string;
      clock.set('14:20');
      await api().post(`${base}/${timer}/stop`).expect(200); // 1200 s
      clock.set('20:00');
      await start({ directionId: otherDirectionId }).expect(201); // open: never in the list
      return { topic };
    }

    it('lists completed sessions only, newest start first, with the total of all rows', async () => {
      await seed();

      const res = await api().get(base).expect(200);

      expect(res.body.items.map((s: { startedAt: string }) => s.startedAt)).toEqual([
        iso('14:00'),
        iso('12:00'),
        iso('11:00'),
        iso('09:00'),
        iso('08:00'),
      ]);
      expect(res.body).toMatchObject({
        total: 5,
        page: 1,
        pageSize: 20,
        totalSeconds: 1800 + 3600 + 900 + 2700 + 1200,
      });
    });

    it('pages the list and keeps totalSeconds for the whole filter, not the page', async () => {
      await seed();

      const first = await api().get(`${base}?pageSize=2`).expect(200);
      const second = await api().get(`${base}?pageSize=2&page=2`).expect(200);
      const last = await api().get(`${base}?pageSize=2&page=3`).expect(200);

      expect(first.body.items).toHaveLength(2);
      expect(second.body.items).toHaveLength(2);
      expect(last.body.items).toHaveLength(1);
      expect([first, second, last].map((r) => r.body.totalSeconds)).toEqual([10200, 10200, 10200]);
      const ids = [first, second, last].flatMap((r) => r.body.items.map((s: { id: string }) => s.id));
      expect(new Set(ids).size).toBe(5);
    });

    it('filters by period: from is inclusive, to is exclusive', async () => {
      await seed();

      const res = await api()
        .get(`${base}?from=${encodeURIComponent(iso('09:00'))}&to=${encodeURIComponent(iso('12:00'))}`)
        .expect(200);

      expect(res.body.items.map((s: { startedAt: string }) => s.startedAt)).toEqual([iso('11:00'), iso('09:00')]);
      expect(res.body).toMatchObject({ total: 2, totalSeconds: 4500 });
    });

    it('filters by direction, topic and type', async () => {
      const { topic } = await seed();

      const math = await api().get(`${base}?directionId=${otherDirectionId}`).expect(200);
      expect(math.body).toMatchObject({ total: 2, totalSeconds: 6300 });

      const byTopic = await api().get(`${base}?topicId=${topic}`).expect(200);
      expect(byTopic.body).toMatchObject({ total: 1, totalSeconds: 1800 });

      const timers = await api().get(`${base}?type=TIMER`).expect(200);
      expect(timers.body).toMatchObject({ total: 1, totalSeconds: 1200 });
      const manuals = await api().get(`${base}?type=MANUAL`).expect(200);
      expect(manuals.body.total).toBe(4);
    });

    it('gives an empty page with zero seconds when nothing matches', async () => {
      const res = await api().get(base).expect(200);
      expect(res.body).toEqual({ items: [], total: 0, page: 1, pageSize: 20, totalSeconds: 0 });
    });

    it('answers 400 for from >= to and for bad paging', async () => {
      const same = encodeURIComponent(iso('10:00'));
      await api().get(`${base}?from=${same}&to=${same}`).expect(400);
      await api().get(`${base}?pageSize=101`).expect(400);
    });
  });

  // ------------------------------------------------------------------- activity

  describe('activity log', () => {
    it('records completed, logged, deleted and discarded sessions, without titles or notes', async () => {
      clock.set('10:00');
      const topic = await topicIn(directionId);
      const id = (await start({ topicId: topic, title: 'Secret title', notes: 'Secret notes' }).expect(201)).body
        .id as string;
      expect(await prisma.activityLog.count()).toBe(0); // start is not logged
      await api().post(`${base}/${id}/pause`).expect(200);
      await api().post(`${base}/${id}/resume`).expect(200);
      await api().patch(`${base}/${id}`).send({ title: 'Other' }).expect(200);
      expect(await prisma.activityLog.count()).toBe(0); // pause, resume and edits are not logged

      clock.set('11:25');
      await api().post(`${base}/${id}/stop`).expect(200);
      const [completed] = await activity('SESSION_COMPLETED');
      expect(completed).toMatchObject({
        entityType: 'learning_session',
        entityId: id,
        description: 'Completed a 1 h 25 min session in System Design',
        metadata: { type: 'TIMER', durationSeconds: 5100, directionId, topicId: topic },
      });

      clock.set('13:00');
      const logged = (await manual('12:00', 45, { title: 'Secret title' }).expect(201)).body.id as string;
      const [loggedRow] = await activity('SESSION_LOGGED');
      expect(loggedRow).toMatchObject({
        entityId: logged,
        description: 'Logged a 45 min session in System Design',
        metadata: { type: 'MANUAL', durationSeconds: 2700, directionId, topicId: null },
      });

      await api().delete(`${base}/${logged}`).expect(204);
      const [deletedRow] = await activity('SESSION_DELETED');
      expect(deletedRow).toMatchObject({
        entityId: logged,
        description: 'Deleted a 45 min session in System Design',
        metadata: { type: 'MANUAL', durationSeconds: 2700 },
      });

      clock.set('14:00');
      const open = (await start().expect(201)).body.id as string;
      await api().delete(`${base}/${open}`).expect(204);
      const [discarded] = await activity('SESSION_DISCARDED');
      expect(discarded).toMatchObject({
        entityId: open,
        description: 'Discarded a running session in System Design',
        metadata: { type: 'TIMER', durationSeconds: null },
      });

      expect(JSON.stringify(await prisma.activityLog.findMany())).not.toContain('Secret');
    });

    it('uses the short text for a session under a minute', async () => {
      clock.set('10:00');
      const id = (await start().expect(201)).body.id as string;
      await api().post(`${base}/${id}/stop`).expect(200);
      const [row] = await activity('SESSION_COMPLETED');
      expect(row?.description).toBe('Completed a < 1 min session in System Design');
    });
  });
});
