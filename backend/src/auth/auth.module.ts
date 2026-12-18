import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuditService } from './audit.service.js';
import { AuthCryptoService } from './auth-crypto.service.js';
import { AuthController } from './auth.controller.js';
import { AuthGuard } from './auth.guard.js';
import { AuthService } from './auth.service.js';
import { LockoutService } from './lockout.service.js';
import { PasswordService } from './password.service.js';
import { RecoveryCodesService } from './recovery-codes.service.js';
import { SessionService } from './session.service.js';
import { TotpService } from './totp.service.js';

@Module({
  controllers: [AuthController],
  providers: [
    AuthService,
    AuthCryptoService,
    PasswordService,
    TotpService,
    RecoveryCodesService,
    LockoutService,
    SessionService,
    AuditService,
    AuthGuard,
    // Registers the guard for EVERY route. useExisting (not useClass) so tests
    // can replace it with overrideProvider(AuthGuard).
    { provide: APP_GUARD, useExisting: AuthGuard },
  ],
})
export class AuthModule {}
