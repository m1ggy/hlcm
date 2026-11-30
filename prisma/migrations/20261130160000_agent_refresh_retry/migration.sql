-- The replaced refresh token, accepted once more for a few minutes after a
-- refresh whose reply the app never got (src/lib/agent-auth.ts#refreshDevice).
ALTER TABLE "agent_devices" ADD COLUMN "previousRefreshTokenHash" TEXT,
ADD COLUMN "rotatedAt" TIMESTAMP(3);
