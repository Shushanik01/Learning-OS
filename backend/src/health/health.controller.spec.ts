import { HealthCheckService, PrismaHealthIndicator } from '@nestjs/terminus';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service.js';
import { HealthController } from './health.controller.js';

describe('HealthController', () => {
  const check = vi.fn();
  const pingCheck = vi.fn();
  const prisma = {};
  let controller: HealthController;

  beforeEach(async () => {
    check.mockReset().mockImplementation(async (indicators: (() => unknown)[]) => {
      await Promise.all(indicators.map((indicator) => indicator()));
      return { status: 'ok' };
    });
    pingCheck.mockReset().mockResolvedValue({ database: { status: 'up' } });

    const module = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        { provide: HealthCheckService, useValue: { check } },
        { provide: PrismaHealthIndicator, useValue: { pingCheck } },
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    controller = module.get(HealthController);
  });

  it('live runs no indicators, so it cannot depend on the database', async () => {
    await controller.live();

    expect(check).toHaveBeenCalledWith([]);
    expect(pingCheck).not.toHaveBeenCalled();
  });

  it('ready pings the database through Prisma', async () => {
    await controller.ready();

    expect(pingCheck).toHaveBeenCalledWith('database', prisma, {
      timeout: 3000,
    });
  });
});
