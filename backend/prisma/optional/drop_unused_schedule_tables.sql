-- OPTIONAL, run only after you have verified the new planner and taken a backup (pg_dump). Not part of migrations/.
-- The old draft-schedule tables are no longer used by the application.
DROP TABLE IF EXISTS "ScheduledBlock";
DROP TABLE IF EXISTS "ScheduleVersion";
