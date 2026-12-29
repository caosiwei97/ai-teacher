// Redis Pub/Sub 跨 DB 广播，消息和中止信号必须共用同一前缀。
export function chatChannels(
  sessionId: string,
  redisUrl: string,
  prefix = process.env.REDIS_CHANNEL_PREFIX,
) {
  const url = new URL(redisUrl);
  const db = url.pathname.slice(1) || url.searchParams.get("db") || "0";
  if (db && !/^\d+$/.test(db)) throw new Error("REDIS_URL 的 DB 编号无效");
  const namespace = prefix?.trim().replace(/:+$/, "") || `db${Number(db)}`;
  const stream = `${namespace}:chat:${sessionId}`;
  return { stream, control: `${stream}:control` };
}
