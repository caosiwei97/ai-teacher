-- CreateTable
CREATE TABLE "LlmGeneration" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "messageId" TEXT,
    "turnTraceId" TEXT,
    "jobId" TEXT,
    "stepIndex" INTEGER,
    "phase" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "modelId" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'running',
    "pricingStatus" TEXT NOT NULL DEFAULT 'pending',
    "aggregatedAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "durationMs" INTEGER,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "reasoningTokens" INTEGER NOT NULL DEFAULT 0,
    "cacheReadTokens" INTEGER NOT NULL DEFAULT 0,
    "cacheWriteTokens" INTEGER NOT NULL DEFAULT 0,
    "inputCostFen" DECIMAL(12,4),
    "cacheReadCostFen" DECIMAL(12,4),
    "cacheWriteCostFen" DECIMAL(12,4),
    "outputCostFen" DECIMAL(12,4),
    "totalCostFen" DECIMAL(12,4),
    "errorMessage" TEXT,
    "promptBreakdown" JSONB,

    CONSTRAINT "LlmGeneration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ToolSpan" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "messageId" TEXT,
    "turnTraceId" TEXT,
    "generationId" TEXT,
    "toolCallId" TEXT,
    "toolName" TEXT NOT NULL,
    "stepIndex" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'running',
    "aggregatedAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "durationMs" INTEGER,
    "errorMessage" TEXT,
    "paramsJson" JSONB,
    "resultSummary" TEXT,

    CONSTRAINT "ToolSpan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TurnTrace" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "jobId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'running',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "durationMs" INTEGER,
    "generationCount" INTEGER NOT NULL DEFAULT 0,
    "toolCount" INTEGER NOT NULL DEFAULT 0,
    "stepCount" INTEGER NOT NULL DEFAULT 0,
    "totalInputTokens" INTEGER NOT NULL DEFAULT 0,
    "totalOutputTokens" INTEGER NOT NULL DEFAULT 0,
    "totalCacheReadTokens" INTEGER NOT NULL DEFAULT 0,
    "knownCostFen" DECIMAL(12,4) NOT NULL DEFAULT 0,
    "unpricedGenerationCount" INTEGER NOT NULL DEFAULT 0,
    "usageMissingCount" INTEGER NOT NULL DEFAULT 0,
    "errorMessage" TEXT,

    CONSTRAINT "TurnTrace_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LlmGeneration_sessionId_startedAt_idx" ON "LlmGeneration"("sessionId", "startedAt");

-- CreateIndex
CREATE INDEX "LlmGeneration_messageId_idx" ON "LlmGeneration"("messageId");

-- CreateIndex
CREATE INDEX "LlmGeneration_turnTraceId_idx" ON "LlmGeneration"("turnTraceId");

-- CreateIndex
CREATE INDEX "ToolSpan_sessionId_startedAt_idx" ON "ToolSpan"("sessionId", "startedAt");

-- CreateIndex
CREATE INDEX "ToolSpan_generationId_idx" ON "ToolSpan"("generationId");

-- CreateIndex
CREATE INDEX "ToolSpan_turnTraceId_idx" ON "ToolSpan"("turnTraceId");

-- CreateIndex
CREATE UNIQUE INDEX "TurnTrace_messageId_key" ON "TurnTrace"("messageId");

-- CreateIndex
CREATE INDEX "TurnTrace_sessionId_startedAt_idx" ON "TurnTrace"("sessionId", "startedAt");
