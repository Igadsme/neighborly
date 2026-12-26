/*
  Both people describe the item when they confirm a handoff, but only one
  report per handoff was allowed, so the second confirmation always failed.
  This replaces the rule with a weaker one, so no existing row can break it.
*/

-- DropIndex
DROP INDEX "BorrowConditionReport_handoffId_key";

-- CreateIndex
CREATE UNIQUE INDEX "BorrowConditionReport_handoffId_reportedById_key" ON "BorrowConditionReport"("handoffId", "reportedById");
