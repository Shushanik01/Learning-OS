import { z } from 'zod';
import { PASSWORD_MAX_LENGTH } from './auth.constants.js';
import { checkPasswordPolicy } from './password-policy.js';

/** Trimmed and lower-cased here, so uniqueness and lockout counting are case-insensitive. */
const email = z.string().max(255).trim().toLowerCase().pipe(z.email());

/** Authenticator apps show "123 456"; spaces are ignored. */
const totpCode = z
  .string()
  .max(16)
  .transform((value) => value.replace(/\s/g, ''))
  .pipe(z.string().regex(/^\d{6}$/, 'Must be a 6-digit code'));

const recoveryCode = z.string().min(8).max(40);

const anyPassword = z.string().min(1).max(PASSWORD_MAX_LENGTH);

export const RegisterSchema = z.strictObject({
  email,
  password: z.string().superRefine((value, ctx) => {
    const problem = checkPasswordPolicy(value);
    if (problem !== undefined) ctx.addIssue({ code: 'custom', message: problem });
  }),
  setupToken: z.string().min(1).max(256),
});

export const ConfirmTotpSchema = z.strictObject({
  email,
  password: anyPassword,
  totpCode,
});

export const LoginSchema = z
  .strictObject({
    email,
    password: anyPassword,
    totpCode: totpCode.optional(),
    recoveryCode: recoveryCode.optional(),
  })
  .refine((value) => (value.totpCode === undefined) !== (value.recoveryCode === undefined), {
    message: 'Provide either totpCode or recoveryCode',
  });

export const RegenerateRecoveryCodesSchema = z.strictObject({ totpCode });

export type RegisterDto = z.infer<typeof RegisterSchema>;
export type ConfirmTotpDto = z.infer<typeof ConfirmTotpSchema>;
export type LoginDto = z.infer<typeof LoginSchema>;
export type RegenerateRecoveryCodesDto = z.infer<typeof RegenerateRecoveryCodesSchema>;
