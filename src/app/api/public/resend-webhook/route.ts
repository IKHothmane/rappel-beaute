import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { applyProviderEvent } from "@/lib/db/prospect-campaigns";
import { runInScope } from "@/lib/db/tenant-context";
import { publicRoute } from "@/lib/http/route-scope";
import { logger } from "@/lib/logger";
import { parseResendEvent, verifySvixSignature } from "@/lib/prospects/campaigns/webhook";
import { readBodyBytesCapped } from "@/lib/auth/auth-route-utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 64 * 1024;

/**
 * Webhook Resend (livraison, ouverture, clic, rebond, plainte) → statistiques des campagnes de prospection.
 * Signature Svix obligatoire (RESEND_WEBHOOK_SECRET) : sans secret ou avec une signature fausse, rien n'est lu.
 * Les événements d'autres e-mails (transactionnels) ne correspondent à aucun destinataire et sont ignorés.
 */
export const POST = publicRoute(async function POST(request: NextRequest) {
  const secret = process.env.RESEND_WEBHOOK_SECRET?.trim() ?? "";
  if (!secret) return NextResponse.json({ error: "Introuvable." }, { status: 404 });
  const bytes = await readBodyBytesCapped(request, MAX_BYTES);
  if (!bytes) return NextResponse.json({ error: "Corps trop volumineux." }, { status: 413 });
  const body = Buffer.from(bytes).toString("utf8");
  const valid = verifySvixSignature({
    secret,
    body,
    id: request.headers.get("svix-id"),
    timestamp: request.headers.get("svix-timestamp"),
    signature: request.headers.get("svix-signature"),
  });
  if (!valid) return NextResponse.json({ error: "Signature invalide." }, { status: 401 });

  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return NextResponse.json({ error: "Corps JSON invalide." }, { status: 400 });
  }
  const event = parseResendEvent(payload);
  if (!event) return NextResponse.json({ ok: true, ignored: true });
  try {
    const matched = await runInScope({ kind: "platform", reason: "webhook Resend (signature Svix vérifiée)" }, () =>
      applyProviderEvent(event.emailId, event.kind),
    );
    return NextResponse.json({ ok: true, matched });
  } catch {
    logger.error("webhook Resend : échec", { route: "resend-webhook" });
    // 500 : Resend réessaie l'événement plus tard.
    return NextResponse.json({ error: "Traitement impossible." }, { status: 500 });
  }
});
