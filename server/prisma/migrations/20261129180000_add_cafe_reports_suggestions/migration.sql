-- CreateEnum
CREATE TYPE "CafeReportReason" AS ENUM ('CLOSED', 'NOT_A_CAFE', 'WRONG_INFO', 'OTHER');

-- CreateEnum
CREATE TYPE "PlaceOverrideAction" AS ENUM ('HIDE', 'ALLOW');

-- CreateTable
CREATE TABLE "CafeReport" (
    "id" SERIAL NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "googlePlaceId" TEXT NOT NULL,
    "cafeName" TEXT NOT NULL,
    "reason" "CafeReportReason" NOT NULL,
    "comment" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "resolution" TEXT,
    "reporterId" INTEGER NOT NULL,

    CONSTRAINT "CafeReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CafeSuggestion" (
    "id" SERIAL NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "name" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "comment" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "resolution" TEXT,
    "googlePlaceId" TEXT,
    "userId" INTEGER NOT NULL,

    CONSTRAINT "CafeSuggestion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlaceOverride" (
    "googlePlaceId" TEXT NOT NULL,
    "action" "PlaceOverrideAction" NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlaceOverride_pkey" PRIMARY KEY ("googlePlaceId")
);

-- CreateIndex
CREATE UNIQUE INDEX "CafeReport_googlePlaceId_reporterId_key" ON "CafeReport"("googlePlaceId", "reporterId");

-- AddForeignKey
ALTER TABLE "CafeReport" ADD CONSTRAINT "CafeReport_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CafeSuggestion" ADD CONSTRAINT "CafeSuggestion_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

