-- AlterTable
ALTER TABLE "User" ADD COLUMN     "banReviewRequestedAt" TIMESTAMP(3),
ADD COLUMN     "bannedAt" TIMESTAMP(3),
ADD COLUMN     "reportsCountedSince" TIMESTAMP(3),
ADD COLUMN     "suspendedUntil" TIMESTAMP(3),
ADD COLUMN     "suspensionCount" INTEGER NOT NULL DEFAULT 0;

