import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { PrismaService } from './prisma.service.js';

describe('PrismaService', () => {
  it('builds a client from DATABASE_URL without opening a connection', async () => {
    const get = vi.fn().mockReturnValue('postgresql://u:p@localhost:5432/db');
    const config = { get } as unknown as ConfigService<Env, true>;

    const service = new PrismaService(config);

    expect(get).toHaveBeenCalledWith('DATABASE_URL', { infer: true });
    expect(service.learningDirection).toBeDefined();
    await expect(service.onModuleDestroy()).resolves.toBeUndefined();
  });
});
