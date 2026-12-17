-- CreateTable
CREATE TABLE "ReviewPromptLog" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReviewPromptLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ReviewPromptLog_shop_createdAt_idx" ON "ReviewPromptLog"("shop", "createdAt");
