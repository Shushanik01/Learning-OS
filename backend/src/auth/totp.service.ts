import { Injectable } from '@nestjs/common';
import { generateSecret, generateURI, verifySync } from 'otplib';
import QRCode from 'qrcode';
import { TOTP_ISSUER } from './auth.constants.js';

export type TotpCheck =
  | { valid: true; timeStep: number }
  | { valid: false };

@Injectable()
export class TotpService {
  /** 160-bit random secret, Base32 (what authenticator apps expect). */
  generateSecret(): string {
    return generateSecret();
  }

  /** otpauth:// URI: Microsoft Authenticator reads it from the QR code. */
  uri(secret: string, accountName: string): string {
    return generateURI({ issuer: TOTP_ISSUER, label: accountName, secret });
  }

  qrCodeDataUrl(uri: string): Promise<string> {
    return QRCode.toDataURL(uri, { margin: 1, width: 240 });
  }

  /**
   * RFC 6238, 6 digits, 30-second step. epochTolerance 30 accepts the previous
   * and the next step (clock skew of one step). `afterTimeStep` rejects any
   * step that was already used, so a code cannot be replayed.
   */
  verify(secret: string, code: string, lastUsedStep: number | null): TotpCheck {
    const result = verifySync({
      secret,
      token: code,
      epochTolerance: 30,
      ...(lastUsedStep !== null && { afterTimeStep: lastUsedStep }),
    });
    // The result type is shared with HOTP, which has no time step.
    return result.valid && 'timeStep' in result
      ? { valid: true, timeStep: result.timeStep }
      : { valid: false };
  }
}
