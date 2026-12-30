import { Queue } from "bullmq";
import Redis from "ioredis";

const REDIS_URL = process.env.REDIS_URL || "redis://localhost:6379";

const globalForQueue = globalThis as unknown as {
  redisClient?: Redis;
  execQueue?: Queue;
  platformImportQueue?: Queue;
  mcqImportQueue?: Queue;
  autoSubmitQueue?: Queue;
};

export function getRedis(): Redis {
  if (!globalForQueue.redisClient) {
    globalForQueue.redisClient = new Redis(REDIS_URL, {
      maxRetriesPerRequest: 1,
      connectTimeout: 5000,
      ...(REDIS_URL.startsWith("rediss://") ? { tls: { rejectUnauthorized: false } } : {}),
    });
  }
  return globalForQueue.redisClient;
}

export function getExecutionQueue(): Queue {
  if (!globalForQueue.execQueue) {
    globalForQueue.execQueue = new Queue("code-execution", {
      connection: getRedis() as never,
      defaultJobOptions: {
        // A remote POST may have executed before a disconnect: no blind replay.
        attempts: 1,
        removeOnComplete: 500,
        removeOnFail: 200,
      },
    });
  }
  return globalForQueue.execQueue;
}

export function getPlatformImportQueue(): Queue {
  if (!globalForQueue.platformImportQueue) {
    globalForQueue.platformImportQueue = new Queue("platform-import", {
      connection: getRedis() as never,
      defaultJobOptions: {
        attempts: 2,
        backoff: { type: "exponential", delay: 1000 },
        removeOnComplete: 200,
        removeOnFail: 100,
      },
    });
  }
  return globalForQueue.platformImportQueue;
}

export function getMcqImportQueue(): Queue {
  if (!globalForQueue.mcqImportQueue) {
    globalForQueue.mcqImportQueue = new Queue("mcq-import", {
      connection: getRedis() as never,
      defaultJobOptions: {
        attempts: 2,
        backoff: { type: "exponential", delay: 1000 },
        removeOnComplete: 200,
        removeOnFail: 100,
      },
    });
  }
  return globalForQueue.mcqImportQueue;
}

export function getAutoSubmitQueue(): Queue {
  if (!globalForQueue.autoSubmitQueue) {
    globalForQueue.autoSubmitQueue = new Queue("attempt-auto-submit", {
      connection: getRedis() as never,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: "exponential", delay: 1000 },
        removeOnComplete: 500,
        removeOnFail: 200,
      },
    });
  }
  return globalForQueue.autoSubmitQueue;
}

export async function publishRealtimeEvent(room: string, event: string, data: unknown) {
  try {
    await getRedis().publish("realtime:emit", JSON.stringify({ room, event, data }));
  } catch (e) {
    console.error("[realtime-pub] Failed to publish:", e);
  }
}
