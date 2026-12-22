#!/usr/bin/env node
/**
 * Local file storage for development and tests: Garage, an S3-compatible
 * server, in a Docker container. Production uses Cloudflare R2 instead; the
 * backend talks to both through the same S3 API.
 *
 *   npm run storage:up      create or start the container and configure buckets
 *   npm run storage:down    stop the container (files are kept in Docker volumes)
 *   npm run storage:status  show whether it is running
 *
 * `up` adds any missing STORAGE_* lines to backend/.env with freshly generated
 * keys. It never prints a key or secret.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  HeadBucketCommand,
  PutBucketCorsCommand,
  PutBucketLifecycleConfigurationCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { parse } from 'dotenv';

const IMAGE = 'dxflrs/garage:v2.6.0';
const CONTAINER = 'learning-os-storage';
const VOLUMES = { meta: 'learning-os-storage-meta', data: 'learning-os-storage-data' };
const TEST_BUCKET = 'learning-os-files-test';

const backendDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const envPath = resolve(backendDir, '.env');
const configPath = resolve(backendDir, 'docker', 'garage.toml');

/** Values written to .env when missing. Secrets are generated, never fixed. */
function defaults() {
  return {
    STORAGE_ENDPOINT: 'http://localhost:3900',
    STORAGE_REGION: 'garage',
    // Garage key ids start with "GK"; the format follows Garage's quick start.
    STORAGE_ACCESS_KEY_ID: `GK${randomBytes(16).toString('hex')}`,
    STORAGE_SECRET_ACCESS_KEY: randomBytes(32).toString('hex'),
    STORAGE_FILES_BUCKET: 'learning-os-files',
    TEST_STORAGE_FILES_BUCKET: TEST_BUCKET,
    GARAGE_RPC_SECRET: randomBytes(32).toString('hex'),
  };
}

function ensureEnv() {
  if (!existsSync(envPath)) {
    throw new Error('backend/.env does not exist. Copy .env.example to .env first.');
  }
  const current = parse(readFileSync(envPath));
  const missing = Object.entries(defaults()).filter(([key]) => !current[key]);
  if (missing.length > 0) {
    const lines = [
      '',
      '# --- Local file storage (Garage, added by `npm run storage:up`) --------',
      '# Development only. In production these point at Cloudflare R2.',
      ...missing.map(([key, value]) => `${key}=${value}`),
      '',
    ];
    appendFileSync(envPath, lines.join('\n'));
    console.log(`Added to backend/.env: ${missing.map(([key]) => key).join(', ')}`);
  }
  return { ...current, ...Object.fromEntries(missing) };
}

function docker(args, options = {}) {
  return execFileSync('docker', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  }).trim();
}

/** 'running', 'stopped' or 'missing'. */
function containerState() {
  try {
    return docker(['inspect', '-f', '{{.State.Running}}', CONTAINER]) === 'true'
      ? 'running'
      : 'stopped';
  } catch {
    return 'missing';
  }
}

function startContainer(env) {
  const state = containerState();
  if (state === 'running') return;
  if (state === 'stopped') {
    docker(['start', CONTAINER]);
    return;
  }
  // `-e NAME` without a value copies the variable from the environment given
  // to docker, so the secrets never appear on a command line.
  docker(
    [
      'run', '-d',
      '--name', CONTAINER,
      '--restart', 'unless-stopped',
      // Only this computer can reach it.
      '-p', '127.0.0.1:3900:3900',
      '--mount', `type=volume,source=${VOLUMES.meta},target=/var/lib/garage/meta`,
      '--mount', `type=volume,source=${VOLUMES.data},target=/var/lib/garage/data`,
      '--mount', `type=bind,source=${configPath},target=/etc/garage.toml,readonly`,
      '-e', 'GARAGE_RPC_SECRET',
      '-e', 'GARAGE_DEFAULT_ACCESS_KEY',
      '-e', 'GARAGE_DEFAULT_SECRET_KEY',
      '-e', 'GARAGE_DEFAULT_BUCKET',
      IMAGE,
      '/garage', 'server', '--single-node', '--default-bucket',
    ],
    {
      env: {
        ...process.env,
        GARAGE_RPC_SECRET: env.GARAGE_RPC_SECRET,
        GARAGE_DEFAULT_ACCESS_KEY: env.STORAGE_ACCESS_KEY_ID,
        GARAGE_DEFAULT_SECRET_KEY: env.STORAGE_SECRET_ACCESS_KEY,
        GARAGE_DEFAULT_BUCKET: env.STORAGE_FILES_BUCKET,
      },
    },
  );
}

function s3Client(env) {
  return new S3Client({
    endpoint: env.STORAGE_ENDPOINT,
    region: env.STORAGE_REGION,
    forcePathStyle: true,
    credentials: {
      accessKeyId: env.STORAGE_ACCESS_KEY_ID,
      secretAccessKey: env.STORAGE_SECRET_ACCESS_KEY,
    },
    // R2 and Garage do not support the SDK's default CRC32 upload checksums.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}

async function waitForBucket(client, bucket) {
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      await client.send(new HeadBucketCommand({ Bucket: bucket }));
      return;
    } catch (error) {
      if (Date.now() > deadline) {
        throw new Error(`Storage did not become ready: ${error.name ?? error}`);
      }
      await new Promise((resolveWait) => setTimeout(resolveWait, 1000));
    }
  }
}

/** The test bucket is separate, so tests can empty it without touching dev files. */
function ensureTestBucket(env) {
  const bucket = env.TEST_STORAGE_FILES_BUCKET;
  try {
    docker(['exec', CONTAINER, '/garage', 'bucket', 'create', bucket]);
  } catch (error) {
    if (!/already exists/i.test(String(error.stderr ?? error.message))) throw error;
  }
  docker([
    'exec', CONTAINER, '/garage', 'bucket', 'allow',
    '--read', '--write', '--owner', bucket,
    '--key', env.STORAGE_ACCESS_KEY_ID,
  ]);
}

async function configureBucket(client, bucket, origins) {
  // The browser uploads (PUT) and reads (GET, with Range for PDF viewers)
  // directly from storage, so the app's origin must be allowed.
  await client.send(
    new PutBucketCorsCommand({
      Bucket: bucket,
      CORSConfiguration: {
        CORSRules: [
          {
            AllowedOrigins: origins,
            AllowedMethods: ['GET', 'HEAD', 'PUT'],
            AllowedHeaders: ['content-type', 'range'],
            ExposeHeaders: ['ETag', 'Content-Length', 'Content-Range', 'Content-Disposition'],
            MaxAgeSeconds: 3600,
          },
        ],
      },
    }),
  );
  // Unfinished uploads are not user documents; anything left under pending/
  // is removed after a day (same rule as planned for R2).
  try {
    await client.send(
      new PutBucketLifecycleConfigurationCommand({
        Bucket: bucket,
        LifecycleConfiguration: {
          Rules: [
            {
              ID: 'expire-pending-uploads',
              Status: 'Enabled',
              Filter: { Prefix: 'pending/' },
              Expiration: { Days: 1 },
              AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 },
            },
          ],
        },
      }),
    );
  } catch (error) {
    console.warn(`Lifecycle rule not set on ${bucket}: ${error.name ?? error}`);
  }
}

async function up() {
  const env = ensureEnv();
  startContainer(env);
  const client = s3Client(env);
  await waitForBucket(client, env.STORAGE_FILES_BUCKET);
  ensureTestBucket(env);

  const extra = process.argv
    .filter((arg) => arg.startsWith('--origin='))
    .map((arg) => arg.slice('--origin='.length));
  const origins = [...new Set([env.APP_ORIGIN || 'http://localhost:5173', ...extra])];
  for (const bucket of [env.STORAGE_FILES_BUCKET, env.TEST_STORAGE_FILES_BUCKET]) {
    await configureBucket(client, bucket, origins);
  }
  console.log(
    `Storage is running at ${env.STORAGE_ENDPOINT} ` +
      `(buckets: ${env.STORAGE_FILES_BUCKET}, ${env.TEST_STORAGE_FILES_BUCKET}; ` +
      `CORS origins: ${origins.join(', ')}).`,
  );
}

function down() {
  if (containerState() === 'running') docker(['stop', CONTAINER]);
  console.log('Storage stopped. Files stay in the Docker volumes.');
}

const command = process.argv[2] ?? 'up';
try {
  if (command === 'up') await up();
  else if (command === 'down') down();
  else if (command === 'status') console.log(`${CONTAINER}: ${containerState()}`);
  else throw new Error(`Unknown command "${command}". Use up, down or status.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
