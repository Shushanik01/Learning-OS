import { z } from 'zod';
import { MAX_FILE_BYTES } from './file-types.js';

/**
 * Body of POST .../files/uploads. The name is checked again, after
 * normalizing, by normalizeFileName; here only its shape is checked.
 */
export const StartUploadSchema = z.strictObject({
  // Raw length only (a long name is refused with a clear reason by normalizeFileName, which counts
  // 255 code points after NFC and trim); a stricter limit here would count the untrimmed text.
  fileName: z.string().min(1).max(1024),
  fileSize: z.number().int().min(1).max(MAX_FILE_BYTES),
  contentType: z.string().min(1).max(150),
});

export const DownloadQuerySchema = z.strictObject({
  disposition: z.enum(['attachment', 'inline']).default('attachment'),
});

export type StartUploadDto = z.infer<typeof StartUploadSchema>;
export type DownloadQuery = z.infer<typeof DownloadQuerySchema>;
