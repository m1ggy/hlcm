-- Service checklists, Phase 2b (docs/service-checklists-plan.md): a managed
-- client workspace can point at the managing company's Client record for it.
ALTER TABLE "organizations" ADD COLUMN "linkedClientId" TEXT;
