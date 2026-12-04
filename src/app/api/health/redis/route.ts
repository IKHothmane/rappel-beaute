import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { pingRedis } from "@/lib/redis/client";
import { getClientIp } from "@/lib/http/client-ip";
import { consumeDimensions } from "@/lib/rate-limit";
import { publicRoute } from "@/lib/http/route-scope";

export const dynamic = "force-dynamic";

/** Route anonyme : chaque appel ouvre (ou teste) une connexion Redis, d'où une limite par IP. */
export const GET = publicRoute(async function GET(request: NextRequest) {
  const limited = await consumeDimensions([
    { key: `health:redis:${getClientIp(request)}`, limit: 30, windowMs: 60_000 },
  ]);
  if (!limited.allowed) {
    return NextResponse.json(
      { error: "Trop de requêtes." },
      { status: 429, headers: { "Retry-After": String(limited.retryAfterSec ?? 60) } },
    );
  }

  if (!process.env.REDIS_URL) {
    return NextResponse.json({ status: "skipped", message: "REDIS_URL not configured" });
  }

  const ok = await pingRedis();
  return NextResponse.json(
    { status: ok ? "ok" : "error" },
    { status: ok ? 200 : 503 },
  );
});
