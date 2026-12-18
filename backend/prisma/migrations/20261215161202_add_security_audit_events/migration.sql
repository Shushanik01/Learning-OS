-- CreateEnum
CREATE TYPE "security_event_type" AS ENUM ('USER_REGISTERED', 'LOGIN_SUCCESS', 'LOGIN_FAILED', 'LOGIN_BLOCKED', 'LOGOUT', 'TOTP_ENABLED', 'TOTP_VERIFICATION_FAILED', 'RECOVERY_CODES_GENERATED', 'RECOVERY_CODE_USED', 'RECOVERY_CODE_FAILED', 'ACCOUNT_LOCKED');

-- CreateTable
CREATE TABLE "security_audit_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID,
    "type" "security_event_type" NOT NULL,
    "identifier_hash" VARCHAR(64),
    "ip_address" VARCHAR(45),
    "user_agent" VARCHAR(255),
    "request_id" UUID,
    "metadata" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "security_audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "security_audit_events_user_id_created_at_idx" ON "security_audit_events"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "security_audit_events_type_created_at_idx" ON "security_audit_events"("type", "created_at");

-- CreateIndex
CREATE INDEX "security_audit_events_created_at_idx" ON "security_audit_events"("created_at");

-- AddForeignKey
ALTER TABLE "security_audit_events" ADD CONSTRAINT "security_audit_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
