-- Additive, data-preserving migration (no table is dropped, no row is deleted).
-- Every new Task column has a default, so existing tasks stay valid: they become kind='flexible' (or 'fixed' when they already own an appointment).
ALTER TABLE "Task" ADD COLUMN "kind" VARCHAR(8) NOT NULL DEFAULT 'flexible';
ALTER TABLE "Task" ADD COLUMN "categoryId" INTEGER;
ALTER TABLE "Task" ADD COLUMN "preferredStart" VARCHAR(5);
ALTER TABLE "Task" ADD COLUMN "preferredEnd" VARCHAR(5);
ALTER TABLE "Task" ADD COLUMN "strictDeadline" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Task" ADD COLUMN "routine" VARCHAR(8) NOT NULL DEFAULT 'none';
ALTER TABLE "Task" ADD COLUMN "routineDays" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[];
ALTER TABLE "Task" ADD COLUMN "prepareForTaskId" UUID;
UPDATE "Task" SET "kind" = 'fixed' WHERE "appointmentId" IS NOT NULL;
ALTER TABLE "Task" ADD CONSTRAINT "Task_kind_check" CHECK ("kind" IN ('fixed','flexible'));
ALTER TABLE "Task" ADD CONSTRAINT "Task_routine_check" CHECK ("routine" IN ('none','daily','weekly'));
ALTER TABLE "Task" ADD CONSTRAINT "Task_category_check" CHECK ("categoryId" IS NULL OR ("categoryId" BETWEEN 1 AND 38));
ALTER TABLE "Task" ADD CONSTRAINT "Task_prepareFor_fkey" FOREIGN KEY ("prepareForTaskId") REFERENCES "Task"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Task_prepareForTaskId_idx" ON "Task"("prepareForTaskId");

ALTER TABLE "User" ADD COLUMN "profession" VARCHAR(12);
ALTER TABLE "User" ADD COLUMN "planMeta" JSONB;
ALTER TABLE "User" ADD CONSTRAINT "User_profession_check" CHECK ("profession" IS NULL OR "profession" IN ('student','employee','business','freelancer','other'));

-- Proposed / accepted work blocks (replaces the ScheduleVersion/ScheduledBlock draft mechanism, which is no longer used).
CREATE TABLE "PlanBlock" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "userId" UUID NOT NULL,
  "taskId" UUID NOT NULL,
  "startAt" TIMESTAMP(0) NOT NULL,
  "endAt" TIMESTAMP(0) NOT NULL,
  "status" VARCHAR(10) NOT NULL DEFAULT 'proposed',
  "partIndex" INTEGER NOT NULL DEFAULT 1,
  "partCount" INTEGER NOT NULL DEFAULT 1,
  "tag" VARCHAR(12) NOT NULL DEFAULT 'proposed',
  "reason" VARCHAR(300) NOT NULL DEFAULT '',
  "mlScore" DOUBLE PRECISION,
  "changed" BOOLEAN NOT NULL DEFAULT false,
  "movedFromStart" TIMESTAMP(0),
  "movedFromEnd" TIMESTAMP(0),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlanBlock_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PlanBlock_status_check" CHECK ("status" IN ('proposed','accepted')),
  CONSTRAINT "PlanBlock_time_check" CHECK ("endAt" > "startAt")
);
CREATE INDEX "PlanBlock_userId_status_startAt_idx" ON "PlanBlock"("userId","status","startAt");
CREATE INDEX "PlanBlock_taskId_idx" ON "PlanBlock"("taskId");
ALTER TABLE "PlanBlock" ADD CONSTRAINT "PlanBlock_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PlanBlock" ADD CONSTRAINT "PlanBlock_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Accept / edit / drop log. Stored for future use only; nothing reads it for ranking.
CREATE TABLE "PlanFeedback" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "userId" UUID NOT NULL,
  "taskId" UUID,
  "action" VARCHAR(12) NOT NULL,
  "startAt" TIMESTAMP(0),
  "endAt" TIMESTAMP(0),
  "detail" JSONB,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlanFeedback_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PlanFeedback_action_check" CHECK ("action" IN ('accept','edit','drop','delete','approve_move'))
);
CREATE INDEX "PlanFeedback_userId_createdAt_idx" ON "PlanFeedback"("userId","createdAt");
ALTER TABLE "PlanFeedback" ADD CONSTRAINT "PlanFeedback_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
