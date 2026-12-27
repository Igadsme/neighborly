-- Milestone 24: homes, jobs, services, events, lost and found posts and
-- giveaways can be reported directly, so they join the report target types.
ALTER TYPE "ReportTargetType" ADD VALUE 'HOUSING';
ALTER TYPE "ReportTargetType" ADD VALUE 'JOB';
ALTER TYPE "ReportTargetType" ADD VALUE 'SERVICE';
ALTER TYPE "ReportTargetType" ADD VALUE 'COMMUNITY_EVENT';
ALTER TYPE "ReportTargetType" ADD VALUE 'LOST_FOUND';
ALTER TYPE "ReportTargetType" ADD VALUE 'GIVEAWAY';
