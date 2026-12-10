import {type ArgumentMetadata, Injectable, StandardSchemaValidationPipe,} from '@nestjs/common';
import { z } from 'zod';

const CLIENT_INPUT = new Set<ArgumentMetadata['type']>([
  'body',
  'query',
  'param',
]);

@Injectable()
export class ZodValidationPipe extends StandardSchemaValidationPipe {
  constructor() {
    super({ maxErrorMessagesLength: 10_000 });
  }

  override async transform<T = unknown>(
    value: T,
    metadata: ArgumentMetadata,
  ): Promise<T> {
    const { schema, type, data } = metadata;
    const where = `@${type}(${data ? `'${data}'` : ''})`;

    if (!schema) {
      if (CLIENT_INPUT.has(type)) {
        throw new Error(
          `${where} has no Zod schema: add { schema } to the decorator so the input is validated`,
        );
      }
      return value;
    }

    if (
      schema instanceof z.ZodObject &&
      !(schema.def.catchall instanceof z.ZodNever)
    ) {
      throw new Error(
        `${where} schema must be a z.strictObject so unknown keys are rejected`,
      );
    }

    return super.transform(value, metadata);
  }
}
