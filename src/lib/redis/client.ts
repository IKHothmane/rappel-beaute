import { createClient, type RedisClientType } from "redis";
import { logger } from "@/lib/logger";

let client: RedisClientType | null = null;
let connectPromise: Promise<RedisClientType | null> | null = null;
/**
 * Après un échec de connexion, on ne réessaie pas pendant ce délai : sans cela, chaque requête d'authentification
 * attendrait de nouveau le délai de connexion (3 s) tant que Redis est indisponible, et le repli mémoire prend le relais.
 */
const RETRY_AFTER_FAILURE_MS = 10_000;
let lastFailureAt = 0;

export async function getRedis(): Promise<RedisClientType | null> {
  const url = process.env.REDIS_URL;
  if (!url) return null;

  if (client?.isOpen) return client;
  if (lastFailureAt && Date.now() - lastFailureAt < RETRY_AFTER_FAILURE_MS) return null;

  if (!connectPromise) {
    connectPromise = (async () => {
      try {
        const c = createClient({
          url,
          socket: {
            // Évite un hang indéfini si Redis est down (ex. localhost → ::1 en CI).
            connectTimeout: 3_000,
            reconnectStrategy: false,
          },
        });
        c.on("error", (err) => {
          logger.warn("Redis client error", { error: String(err) });
        });
        await c.connect();
        client = c as RedisClientType;
        lastFailureAt = 0;
        return client;
      } catch (err) {
        lastFailureAt = Date.now();
        logger.warn("Redis unavailable — fallback mémoire", { error: String(err) });
        return null;
      } finally {
        connectPromise = null;
      }
    })();
  }

  return connectPromise;
}

/** Tests : oublie l'échec de connexion mémorisé. */
export function resetRedisFailureForTests(): void {
  lastFailureAt = 0;
  client = null;
  connectPromise = null;
}

export async function pingRedis(): Promise<boolean> {
  try {
    const c = await getRedis();
    if (!c) return false;
    const pong = await c.ping();
    return pong === "PONG";
  } catch {
    return false;
  }
}

