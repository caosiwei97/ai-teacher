import { PrismaClient } from "@prisma/client";

// 清理观测数据：① 删 startedAt 早于阈值的三表行；② 删 sessionId 已不存在 Session 的孤儿观测行。
// 用法: pnpm --filter @ai-teacher/db cleanup-observability [--days 30]
async function main() {
  const prisma = new PrismaClient();
  const daysArg = process.argv.find((a) => a.startsWith("--days="));
  const days = daysArg ? Number(daysArg.split("=")[1]) : 30;
  const cutoff = new Date(Date.now() - days * 86400_000);

  try {
    const expired = await prisma.$transaction([
      prisma.toolSpan.deleteMany({ where: { startedAt: { lt: cutoff } } }),
      prisma.llmGeneration.deleteMany({ where: { startedAt: { lt: cutoff } } }),
      prisma.turnTrace.deleteMany({ where: { startedAt: { lt: cutoff } } }),
    ]);
    const expiredTotal = expired.reduce((s, r) => s + r.count, 0);
    console.log(`🗑️  删除 ${days} 天前观测行 ${expiredTotal} 条`);

    // ★ 不全量拉 Session id 到 Node 内存；直接用 NOT EXISTS 清理三表孤儿行。
    const orphan = await prisma.$transaction([
      prisma.$executeRaw`
        DELETE FROM "ToolSpan" t
        WHERE NOT EXISTS (
          SELECT 1 FROM "Session" s WHERE s.id = t."sessionId"
        )
      `,
      prisma.$executeRaw`
        DELETE FROM "LlmGeneration" g
        WHERE NOT EXISTS (
          SELECT 1 FROM "Session" s WHERE s.id = g."sessionId"
        )
      `,
      prisma.$executeRaw`
        DELETE FROM "TurnTrace" tt
        WHERE NOT EXISTS (
          SELECT 1 FROM "Session" s WHERE s.id = tt."sessionId"
        )
      `,
    ]);
    const orphanTotal = orphan.reduce((s, count) => s + Number(count), 0);
    console.log(
      orphanTotal > 0
        ? `🧹 清理孤儿观测行 ${orphanTotal} 条`
        : "✅ 无孤儿观测行",
    );
  } catch (error) {
    console.error("❌ 清理失败:", error);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

main();
