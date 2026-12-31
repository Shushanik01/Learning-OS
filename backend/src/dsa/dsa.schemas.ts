import { z } from 'zod';
import {
  AT_LEAST_ONE_KEY_MESSAGE,
  atLeastOneKey,
  optionalText,
  pageQuery,
  pgText,
  requiredText,
} from '../common/zod-helpers.js';
import { DsaAttemptResult, DsaProblemDifficulty, DsaProblemStatus } from '../generated/prisma/enums.js';
import { resourceUrl } from '../library/resource-url.js';
import { instant } from '../sessions/sessions.schemas.js';

export const TITLE_MAX = 250;
export const PLATFORM_MAX = 50;
export const PROBLEM_TEXT_MAX = 10_000;
export const ATTEMPT_TEXT_MAX = 10_000;
export const PATTERN_NAME_MAX = 200;
export const PATTERN_DESCRIPTION_MAX = 5000;
export const MAX_PATTERNS_PER_PROBLEM = 20;
export const MAX_ATTEMPT_SECONDS = 86_400;

/**
 * Lower-cased, like the id lists of notes: PostgreSQL treats upper and lower case hex as the
 * same uuid, so "ABC..." and "abc..." must count as the same pattern here too.
 */
const patternId = z.uuid().transform((id) => id.toLowerCase());

/** 1..20 different patterns. Duplicates are a mistake of the client, so they are refused. */
const patternIds = z
  .array(patternId)
  .min(1)
  .max(MAX_PATTERNS_PER_PROBLEM)
  .refine((ids) => new Set(ids).size === ids.length, 'Pattern ids must be different from each other');

const PRIMARY_NOT_IN_LIST = 'The primary pattern must be one of patternIds';

const problemFields = {
  title: requiredText(TITLE_MAX),
  difficulty: z.enum(DsaProblemDifficulty),
  status: z.enum(DsaProblemStatus),
  description: optionalText(PROBLEM_TEXT_MAX),
  platform: optionalText(PLATFORM_MAX),
  problemUrl: resourceUrl,
  solutionUrl: resourceUrl,
};

export const CreateProblemSchema = z
  .strictObject({
    title: problemFields.title,
    difficulty: problemFields.difficulty,
    status: problemFields.status.optional(),
    description: problemFields.description.optional(),
    platform: problemFields.platform.optional(),
    problemUrl: problemFields.problemUrl.optional(),
    solutionUrl: problemFields.solutionUrl.optional(),
    patternIds,
    primaryPatternId: patternId,
  })
  .refine((body) => body.patternIds.includes(body.primaryPatternId), {
    message: PRIMARY_NOT_IN_LIST,
    path: ['primaryPatternId'],
  });

export const UpdateProblemSchema = z
  .strictObject({
    title: problemFields.title.optional(),
    difficulty: problemFields.difficulty.optional(),
    status: problemFields.status.optional(),
    description: problemFields.description.optional(),
    platform: problemFields.platform.optional(),
    problemUrl: problemFields.problemUrl.optional(),
    solutionUrl: problemFields.solutionUrl.optional(),
    patternIds: patternIds.optional(),
    primaryPatternId: patternId.optional(),
  })
  .refine(atLeastOneKey, { message: AT_LEAST_ONE_KEY_MESSAGE })
  // Replacing the patterns without saying which one is primary would leave it to a guess.
  .refine((body) => body.patternIds === undefined || body.primaryPatternId !== undefined, {
    message: 'Send primaryPatternId together with patternIds',
    path: ['primaryPatternId'],
  })
  .refine(
    (body) =>
      body.patternIds === undefined ||
      body.primaryPatternId === undefined ||
      body.patternIds.includes(body.primaryPatternId),
    { message: PRIMARY_NOT_IN_LIST, path: ['primaryPatternId'] },
  );

export const ProblemListQuerySchema = z.strictObject({
  patternId: patternId.optional(),
  status: z.enum(DsaProblemStatus).optional(),
  difficulty: z.enum(DsaProblemDifficulty).optional(),
  search: pgText().trim().max(200).optional(),
  ...pageQuery,
});

export const CreatePatternSchema = z.strictObject({
  name: requiredText(PATTERN_NAME_MAX),
  description: optionalText(PATTERN_DESCRIPTION_MAX).optional(),
});

const attemptNotes = {
  approachNotes: optionalText(ATTEMPT_TEXT_MAX).optional(),
  mistakes: optionalText(ATTEMPT_TEXT_MAX).optional(),
  solutionNotes: optionalText(ATTEMPT_TEXT_MAX).optional(),
};
const timeSpentSeconds = z.number().int().min(1).max(MAX_ATTEMPT_SECONDS).nullable().optional();

export const CreateAttemptSchema = z.strictObject({
  result: z.enum(DsaAttemptResult),
  attemptedAt: instant.optional(),
  timeSpentSeconds,
  ...attemptNotes,
});

/** `result` and `attemptedAt` are not here on purpose: strict, so sending them is a 400. */
export const UpdateAttemptSchema = z
  .strictObject({ timeSpentSeconds, ...attemptNotes })
  .refine(atLeastOneKey, { message: AT_LEAST_ONE_KEY_MESSAGE });

export type CreateProblemDto = z.infer<typeof CreateProblemSchema>;
export type UpdateProblemDto = z.infer<typeof UpdateProblemSchema>;
export type ProblemListQuery = z.infer<typeof ProblemListQuerySchema>;
export type CreatePatternDto = z.infer<typeof CreatePatternSchema>;
export type CreateAttemptDto = z.infer<typeof CreateAttemptSchema>;
export type UpdateAttemptDto = z.infer<typeof UpdateAttemptSchema>;
