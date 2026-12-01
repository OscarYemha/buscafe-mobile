-- CreateTable
CREATE TABLE "GoogleApiUsage" (
    "day" DATE NOT NULL,
    "calls" INTEGER NOT NULL DEFAULT 0,
    "limitNotifiedAt" TIMESTAMP(3),

    CONSTRAINT "GoogleApiUsage_pkey" PRIMARY KEY ("day")
);
