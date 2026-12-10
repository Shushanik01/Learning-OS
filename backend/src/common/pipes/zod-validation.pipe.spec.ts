import { BadRequestException } from '@nestjs/common';
import type { ArgumentMetadata } from '@nestjs/common';
import { z } from 'zod';
import { ZodValidationPipe } from './zod-validation.pipe.js';

const LoginSchema = z.strictObject({
  email: z.email(),
  password: z.string().min(8),
  page: z.coerce.number().int().min(1).optional(),
});

const body = (
  schema?: ArgumentMetadata['schema'],
  type: ArgumentMetadata['type'] = 'body',
): ArgumentMetadata => ({ type, schema });

const pipe = new ZodValidationPipe();

async function badRequestOf(value: unknown, metadata: ArgumentMetadata) {
  try {
    await pipe.transform(value, metadata);
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    return (error as BadRequestException).getResponse() as {
      message: string[];
    };
  }
  throw new Error('expected the pipe to reject the value');
}

describe('ZodValidationPipe', () => {
  it('returns the parsed value for valid input, applying coercion', async () => {
    const result = await pipe.transform(
      { email: 'a@b.co', password: 'longenough', page: '2' },
      body(LoginSchema),
    );
    expect(result).toEqual({ email: 'a@b.co', password: 'longenough', page: 2 });
  });

  it('answers 400 with a "path: reason" message per invalid field', async () => {
    const response = await badRequestOf(
      { email: 'nope', password: 'short' },
      body(LoginSchema),
    );
    expect(response.message).toHaveLength(2);
    expect(response.message.join('\n')).toMatch(/^email: /m);
    expect(response.message.join('\n')).toMatch(/^password: /m);
  });

  it('rejects unknown keys', async () => {
    const response = await badRequestOf(
      { email: 'a@b.co', password: 'longenough', isAdmin: true },
      body(LoginSchema),
    );
    expect(response.message.join('\n')).toContain('isAdmin');
  });

  it.each([undefined, null, 'text', 42])('rejects a non-object body (%s)', async (value) => {
    await badRequestOf(value, body(LoginSchema));
  });

  it('never echoes submitted values back', async () => {
    const response = await badRequestOf(
      { email: 'a@b.co', password: 'hunter2' },
      body(LoginSchema),
    );
    expect(JSON.stringify(response)).not.toContain('hunter2');
  });

  it('validates a single param against a primitive schema', async () => {
    const metadata: ArgumentMetadata = {
      type: 'param',
      data: 'id',
      schema: z.uuid(),
    };
    const id = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
    await expect(pipe.transform(id, metadata)).resolves.toBe(id);
    await badRequestOf('not-a-uuid', metadata);
  });

  it('fails closed: body, query and param without a schema are errors', async () => {
    for (const type of ['body', 'query', 'param'] as const) {
      await expect(pipe.transform({}, body(undefined, type))).rejects.toThrow(
        /no Zod schema/,
      );
    }
  });

  it('does not touch custom decorators without a schema', async () => {
    const value = { user: 'x' };
    await expect(pipe.transform(value, body(undefined, 'custom'))).resolves.toBe(
      value,
    );
  });

  it('rejects object schemas that would silently drop unknown keys', async () => {
    await expect(
      pipe.transform({}, body(z.object({ a: z.string() }))),
    ).rejects.toThrow(/strictObject/);
    await expect(
      pipe.transform({ a: 'x' }, body(z.looseObject({ a: z.string() }))),
    ).rejects.toThrow(/strictObject/);
  });
});
