-- Database: TallyHo
-- Schema: public
-- Original statement files are not stored in these tables.
-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

SET search_path TO public;

-- CreateEnum
CREATE TYPE "AccountType" AS ENUM ('chequing', 'savings', 'credit_card', 'other');

-- CreateEnum
CREATE TYPE "StatementStatus" AS ENUM ('processing', 'imported', 'failed');

-- CreateEnum
CREATE TYPE "ProgressStage" AS ENUM ('received', 'parsing', 'normalizing', 'categorizing', 'saving', 'complete', 'failed');

-- CreateEnum
CREATE TYPE "Direction" AS ENUM ('debit', 'credit');

-- CreateEnum
CREATE TYPE "CategorySource" AS ENUM ('model', 'manual');

-- CreateEnum
CREATE TYPE "CategorizationRunStatus" AS ENUM ('running', 'succeeded', 'failed');

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Account" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "institutionName" TEXT,
    "accountType" "AccountType" NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'CAD',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Statement" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "originalFilename" TEXT NOT NULL,
    "fileType" TEXT NOT NULL,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "openingBalance" DECIMAL(19,4),
    "closingBalance" DECIMAL(19,4),
    "status" "StatementStatus" NOT NULL DEFAULT 'processing',
    "progressPercent" SMALLINT NOT NULL DEFAULT 0,
    "progressStage" "ProgressStage" NOT NULL DEFAULT 'received',
    "periodLabel" TEXT NOT NULL,
    "fileChecksum" TEXT NOT NULL,
    "categorizationModel" TEXT,
    "categorizedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Statement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Transaction" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "statementId" UUID NOT NULL,
    "transactionDate" DATE NOT NULL,
    "postedDate" DATE,
    "description" TEXT NOT NULL,
    "normalizedDescription" TEXT,
    "merchant" TEXT,
    "amount" DECIMAL(19,4) NOT NULL,
    "currency" CHAR(3) NOT NULL DEFAULT 'CAD',
    "direction" "Direction" NOT NULL,
    "categoryId" UUID,
    "subcategory" TEXT,
    "includeInSpending" BOOLEAN NOT NULL DEFAULT true,
    "exclusionReason" TEXT,
    "categorizationNote" TEXT,
    "categorySource" "CategorySource",
    "isTransfer" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "sourceFingerprint" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Transaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Category" (
    "id" UUID NOT NULL,
    "userId" UUID,
    "name" TEXT NOT NULL,
    "parentCategoryId" UUID,
    "color" TEXT,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Category_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CategorizationRun" (
    "id" UUID NOT NULL,
    "statementId" UUID NOT NULL,
    "model" TEXT NOT NULL DEFAULT 'llama3.1',
    "status" "CategorizationRunStatus" NOT NULL DEFAULT 'running',
    "requestedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CategorizationRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "Account_userId_idx" ON "Account"("userId");

-- CreateIndex
CREATE INDEX "Statement_userId_idx" ON "Statement"("userId");

-- CreateIndex
CREATE INDEX "Statement_accountId_idx" ON "Statement"("accountId");

-- CreateIndex
CREATE INDEX "Statement_userId_fileChecksum_idx" ON "Statement"("userId", "fileChecksum");

-- CreateIndex
CREATE INDEX "Transaction_userId_idx" ON "Transaction"("userId");

-- CreateIndex
CREATE INDEX "Transaction_statementId_idx" ON "Transaction"("statementId");

-- CreateIndex
CREATE INDEX "Transaction_transactionDate_idx" ON "Transaction"("transactionDate");

-- CreateIndex
CREATE INDEX "Transaction_categoryId_idx" ON "Transaction"("categoryId");

-- CreateIndex
CREATE INDEX "Category_userId_idx" ON "Category"("userId");

-- CreateIndex
CREATE INDEX "Category_parentCategoryId_idx" ON "Category"("parentCategoryId");

-- CreateIndex
CREATE UNIQUE INDEX "CategorizationRun_statementId_key" ON "CategorizationRun"("statementId");

-- AddForeignKey
ALTER TABLE "Account" ADD CONSTRAINT "Account_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Statement" ADD CONSTRAINT "Statement_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Statement" ADD CONSTRAINT "Statement_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_statementId_fkey" FOREIGN KEY ("statementId") REFERENCES "Statement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transaction" ADD CONSTRAINT "Transaction_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Category" ADD CONSTRAINT "Category_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Category" ADD CONSTRAINT "Category_parentCategoryId_fkey" FOREIGN KEY ("parentCategoryId") REFERENCES "Category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CategorizationRun" ADD CONSTRAINT "CategorizationRun_statementId_fkey" FOREIGN KEY ("statementId") REFERENCES "Statement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Amounts are positive. Direction records debit or credit. Refunds stay positive credits.
ALTER TABLE "Transaction"
  ADD CONSTRAINT "Transaction_amount_positive_check" CHECK ("amount" > 0);

ALTER TABLE "Statement"
  ADD CONSTRAINT "Statement_progressPercent_check" CHECK ("progressPercent" BETWEEN 0 AND 100);

ALTER TABLE "Account"
  ADD CONSTRAINT "Account_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$');

ALTER TABLE "Transaction"
  ADD CONSTRAINT "Transaction_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$');

ALTER TABLE "Transaction"
  ADD CONSTRAINT "Transaction_category_source_check" CHECK (
    ("categoryId" IS NULL AND "categorySource" IS NULL)
    OR ("categoryId" IS NOT NULL AND "categorySource" IS NOT NULL)
  );

ALTER TABLE "Category"
  ADD CONSTRAINT "Category_owner_check" CHECK (
    ("isSystem" = true AND "userId" IS NULL)
    OR ("isSystem" = false AND "userId" IS NOT NULL)
  );

CREATE UNIQUE INDEX "Category_system_name_key"
  ON "Category" ("name")
  WHERE "userId" IS NULL AND "isSystem" = true;

CREATE UNIQUE INDEX "Category_user_name_key"
  ON "Category" ("userId", "name")
  WHERE "userId" IS NOT NULL;

CREATE OR REPLACE FUNCTION public.enforce_statement_account_owner()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  account_user uuid;
BEGIN
  SELECT "userId" INTO account_user FROM "Account" WHERE id = NEW."accountId";
  IF account_user IS DISTINCT FROM NEW."userId" THEN
    RAISE EXCEPTION 'Statement user must own the account';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "Statement_account_owner"
BEFORE INSERT OR UPDATE OF "userId", "accountId"
ON "Statement"
FOR EACH ROW
EXECUTE FUNCTION public.enforce_statement_account_owner();

CREATE OR REPLACE FUNCTION public.enforce_transaction_ownership()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  statement_user uuid;
  category_user uuid;
  category_system boolean;
BEGIN
  SELECT "userId" INTO statement_user FROM "Statement" WHERE id = NEW."statementId";
  IF statement_user IS DISTINCT FROM NEW."userId" THEN
    RAISE EXCEPTION 'Transaction user must own the statement';
  END IF;

  IF NEW."categoryId" IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT "userId", "isSystem"
    INTO category_user, category_system
  FROM "Category"
  WHERE id = NEW."categoryId";

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Category does not exist';
  END IF;

  IF category_system OR category_user IS NOT DISTINCT FROM NEW."userId" THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Category is not available to this user';
END;
$$;

CREATE TRIGGER "Transaction_ownership"
BEFORE INSERT OR UPDATE OF "userId", "statementId", "categoryId"
ON "Transaction"
FOR EACH ROW
EXECUTE FUNCTION public.enforce_transaction_ownership();
