-- Notifications: FYI ones go out in an evening digest instead of one email
-- each; unread action-needed ones get one reminder (src/lib/notification-tiers.ts).
ALTER TABLE "notifications" ADD COLUMN "digestedAt" TIMESTAMP(3);
ALTER TABLE "notifications" ADD COLUMN "escalatedAt" TIMESTAMP(3);
CREATE INDEX "notifications_read_createdAt_idx" ON "notifications"("read", "createdAt");

-- Opt-in text for action-needed notifications left unread.
ALTER TABLE "users" ADD COLUMN "smsUnreadAlerts" BOOLEAN NOT NULL DEFAULT false;

-- Everything already here was emailed under the old one-email-each rule:
-- keep it out of the first digest and the first reminder run.
UPDATE "notifications" SET "digestedAt" = "createdAt", "escalatedAt" = "createdAt";
