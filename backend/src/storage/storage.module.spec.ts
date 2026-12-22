import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ObjectStorage, StorageNotConfiguredError } from './object-storage.js';
import { S3ObjectStorage } from './s3-object-storage.js';
import { NotConfiguredObjectStorage, StorageModule } from './storage.module.js';

const configured = {
  STORAGE_ENDPOINT: 'http://localhost:3900',
  STORAGE_REGION: 'garage',
  STORAGE_ACCESS_KEY_ID: 'GKtest',
  STORAGE_SECRET_ACCESS_KEY: 'not-a-real-secret',
  STORAGE_FILES_BUCKET: 'files-test',
};

/** Builds the real StorageModule with a ConfigService that answers from `values` only (not from process.env). */
async function storageFor(values: Record<string, string | undefined>): Promise<ObjectStorage> {
  @Global()
  @Module({
    providers: [{ provide: ConfigService, useValue: { get: (key: string) => values[key] } }],
    exports: [ConfigService],
  })
  class FakeConfigModule {}

  const moduleRef = await Test.createTestingModule({ imports: [FakeConfigModule, StorageModule] }).compile();
  return moduleRef.get(ObjectStorage);
}

describe('StorageModule', () => {
  it('provides S3ObjectStorage when the STORAGE_* variables are set', async () => {
    const storage = await storageFor(configured);

    expect(storage).toBeInstanceOf(S3ObjectStorage);
    expect(storage.configured).toBe(true);
  });

  it.each([
    ['nothing is set', {}],
    ['only the region is set (the default)', { STORAGE_REGION: 'auto' }],
    ['a required value is missing', { ...configured, STORAGE_SECRET_ACCESS_KEY: undefined }],
  ])('provides the not-configured stand-in when %s', async (_name, values) => {
    const storage = await storageFor({ STORAGE_REGION: 'auto', ...values });

    expect(storage).toBeInstanceOf(NotConfiguredObjectStorage);
    expect(storage.configured).toBe(false);
  });

  it('makes every method of the stand-in fail with StorageNotConfiguredError', async () => {
    const storage = await storageFor({ STORAGE_REGION: 'auto' });
    const calls: [string, () => unknown][] = [
      ['presignUpload', () => storage.presignUpload('pending/x', { contentType: 'application/pdf', contentLength: 1, expiresInSeconds: 60 })],
      ['presignDownload', () => storage.presignDownload('files/x.pdf', { expiresInSeconds: 60 })],
      ['head', () => storage.head('pending/x')],
      ['read', () => storage.read('pending/x', { ifMatch: '"a"', maxBytes: 10 })],
      [
        'copy',
        () =>
          storage.copy('pending/x', 'files/x.pdf', {
            ifMatch: '"a"',
            contentType: 'application/pdf',
            contentDisposition: 'attachment',
          }),
      ],
      ['delete', () => storage.delete('pending/x')],
    ];

    for (const [name, call] of calls) {
      // Wrapped in an async function so a synchronous throw and a rejection are treated alike.
      await expect((async () => call())(), name).rejects.toBeInstanceOf(StorageNotConfiguredError);
    }
  });
});
