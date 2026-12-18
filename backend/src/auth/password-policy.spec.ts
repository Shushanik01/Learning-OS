import { checkPasswordPolicy } from './password-policy.js';

describe('checkPasswordPolicy', () => {
  it('requires at least 12 characters', () => {
    expect(checkPasswordPolicy('short-one')).toMatch(/at least 12/);
    expect(checkPasswordPolicy('exactly12chr')).toBeUndefined();
  });

  it('has no composition rules: a long lower-case phrase is fine', () => {
    expect(checkPasswordPolicy('correct horse battery staple')).toBeUndefined();
  });

  it('rejects common and predictable passwords, ignoring case', () => {
    expect(checkPasswordPolicy('Password1234')).toMatch(/common/);
    expect(checkPasswordPolicy('aaaaaaaaaaaaaa')).toMatch(/common/);
    expect(checkPasswordPolicy('123456789012')).toMatch(/common/);
    expect(checkPasswordPolicy('qwertyuiopasdf')).toMatch(/common/);
  });

  it('caps the length so Argon2 cannot be fed a huge input', () => {
    expect(checkPasswordPolicy('x1'.repeat(70))).toMatch(/at most 128/);
  });
});
