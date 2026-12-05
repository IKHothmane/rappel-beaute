import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { cronAuthorized, isDryRun } from "@/lib/cron/auth";
import { runInScope } from "@/lib/db/tenant-context";
import { jobRoute } from "@/lib/http/route-scope";
import { processDueCampaigns } from "@/lib/prospects/campaigns/send";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function run(request: NextRequest) {
  if (!cronAuthorized(request)) return NextResponse.json({ error: "Introuvable." }, { status: 404 });
  // Les campagnes vivent dans des tables plateforme : le secret du cron est vérifié ci-dessus, la portée
  // « platform » n'est adoptée qu'ensuite, pour ce seul traitement.
  const result = await runInScope({ kind: "platform", reason: "cron campagnes prospection" }, () =>
    processDueCampaigns({ dryRun: isDryRun(request) }),
  );
  return NextResponse.json({ ok: true, ...result });
}

export const GET = jobRoute(function GET(request: NextRequest) {
  return run(request);
});

export const POST = jobRoute(function POST(request: NextRequest) {
  return run(request);
});
