import type { INestApplication } from '@nestjs/common';
import {
  DocumentBuilder,
  SwaggerModule,
  type SwaggerDocumentOptions,
} from '@nestjs/swagger';
import { createSchema } from 'zod-openapi';
import type { Env } from './env.js';

export const SWAGGER_PATH = 'api/docs';


export function setupSwagger(
  app: INestApplication,
  nodeEnv: Env['NODE_ENV'],
): boolean {
  if (nodeEnv === 'production') return false;

  const info = new DocumentBuilder()
    .setTitle('Learning OS API')
    .setDescription('Learning OS backend API documentation')
    .setVersion('1.0')
    .build();

  const options: SwaggerDocumentOptions = {
  
    standardSchemaConverter: (schema, { schemaType }) => {
      const converted = createSchema(schema as never, {
        io: schemaType,
        openapiVersion: '3.0.0',
      });
      return { schema: converted.schema, components: converted.components };
    },
  };

  SwaggerModule.setup(SWAGGER_PATH, app, () =>
    SwaggerModule.createDocument(app, info, options),
  );
  return true;
}
