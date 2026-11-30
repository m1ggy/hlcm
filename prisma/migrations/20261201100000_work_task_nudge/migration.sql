-- Nudging the people on a quiet task (src/lib/work-service.ts#nudgeTask).
ALTER TYPE "NotificationType" ADD VALUE 'WORK_TASK_NUDGED';
ALTER TYPE "WorkActivityKind" ADD VALUE 'NUDGED';
