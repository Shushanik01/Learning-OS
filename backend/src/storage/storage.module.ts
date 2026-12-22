import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { type Env, storageConfig } from '../config/env.js';
import {
  ObjectStorage,
  type PresignedRequest,
  StorageNotConfiguredError,
  type StoredObject,
} from './object-storage.js';
import { S3ObjectStorage } from './s3-object-storage.js';

/**
 * Stand-in when STORAGE_* is not set: the app still starts, and every file
 * operation fails with StorageNotConfiguredError (the files API answers 503).
 */
export class NotConfiguredObjectStorage extends ObjectStorage {
  readonly configured = false;

  // async: callers get a rejected promise, like every other implementation,
  // so `.catch()` and Promise.all behave the same as `await` in try/catch.
  private async fail(): Promise<never> {
    throw new StorageNotConfiguredError();
  }

  presignUpload(): Promise<PresignedRequest> {
    return this.fail();
  }
  presignDownload(): Promise<PresignedRequest> {
    return this.fail();
  }
  head(): Promise<StoredObject | null> {
    return this.fail();
  }
  read(): Promise<Uint8Array | null> {
    return this.fail();
  }
  copy(): Promise<void> {
    return this.fail();
  }
  delete(): Promise<void> {
    return this.fail();
  }
}

/** Provides ObjectStorage everywhere. Tests override it with FakeObjectStorage. */
@Global()
@Module({
  providers: [
    {
      provide: ObjectStorage,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): ObjectStorage => {
        const settings = storageConfig({
          STORAGE_ENDPOINT: config.get('STORAGE_ENDPOINT', { infer: true }),
          STORAGE_REGION: config.get('STORAGE_REGION', { infer: true }),
          STORAGE_ACCESS_KEY_ID: config.get('STORAGE_ACCESS_KEY_ID', { infer: true }),
          STORAGE_SECRET_ACCESS_KEY: config.get('STORAGE_SECRET_ACCESS_KEY', { infer: true }),
          STORAGE_FILES_BUCKET: config.get('STORAGE_FILES_BUCKET', { infer: true }),
        });
        return settings ? new S3ObjectStorage(settings) : new NotConfiguredObjectStorage();
      },
    },
  ],
  exports: [ObjectStorage],
})
export class StorageModule {}
