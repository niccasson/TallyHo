-- Database: TallyHo
-- Schema: public
SET search_path TO public;

ALTER TABLE "Statement" ADD COLUMN "columnMapping" JSONB;
ALTER TABLE "Statement" ADD COLUMN "errorMessage" TEXT;
ALTER TABLE "Statement" ADD COLUMN "errorDetails" JSONB;

DROP INDEX "Statement_userId_fileChecksum_idx";
CREATE UNIQUE INDEX "Statement_userId_fileChecksum_key" ON "Statement"("userId", "fileChecksum");
