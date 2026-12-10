import { Redis } from "@upstash/redis";

let redis: Redis | undefined;

/** Create the Upstash client only when cloud storage is configured. */
export function getRedis(): Redis | null {
  if (!process.env.UPSTASH_REDIS_REST_URL || !process.env.UPSTASH_REDIS_REST_TOKEN) {
    return null;
  }

  redis ??= Redis.fromEnv({
    cache: "no-store",
    retry: false,
    signal: () => AbortSignal.timeout(3500),
  });

  return redis;
}
