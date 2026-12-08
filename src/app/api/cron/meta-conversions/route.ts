import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { cronAuthorized, isDryRun } from "@/lib/cron/auth";
import { processMetaConversions } from "@/lib/meta/conversions";
import { logger } from "@/lib/logger";
import { jobRoute } from "@/lib/http/route-scope";

export const dynamic = "force-dynamic";

/** Reprise des envois Conversions API en attente. La réponse ne contient que des compteurs. */
async function run(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Introuvable." }, { status: 404 });
  if (isDryRun(request)) return NextResponse.json({ ok: true, dryRun: true });
  try {
    const result = await processMetaConversions();
    logger.info("meta conversions run", { route: "/api/cron/meta-conversions", ...result });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    logger.error("meta conversions run failed", {
      route: "/api/cron/meta-conversions",
      error: error instanceof Error ? error.name : "unknown",
    });
    return NextResponse.json({ error: "Envoi impossible." }, { status: 500 });
  }
}

export const GET = jobRoute(function GET(request: NextRequest) {
  return run(request);
});

export const POST = jobRoute(function POST(request: NextRequest) {
  return run(request);
});
