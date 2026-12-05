import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { suppressEmail } from "@/lib/db/prospect-campaigns";
import { runInScope } from "@/lib/db/tenant-context";
import { publicRoute } from "@/lib/http/route-scope";
import { logger } from "@/lib/logger";
import { checkRateLimit } from "@/lib/rate-limit";
import { verifyUnsubscribeToken } from "@/lib/prospects/campaigns/token";
import { SITE } from "@/lib/site";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const escapeHtml = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function page(title: string, body: string, status = 200) {
  const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:32px 16px;background:#f7f4f1;font-family:Georgia,serif;color:#1f1a17;">
<main style="max-width:480px;margin:0 auto;background:#fff;border-radius:16px;padding:28px;">
<p style="margin:0 0 8px;font-size:12px;letter-spacing:.16em;text-transform:uppercase;color:#b0894d;">${escapeHtml(SITE.name)}</p>
<h1 style="margin:0 0 12px;font-size:22px;">${escapeHtml(title)}</h1>${body}</main></body></html>`;
  return new NextResponse(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}

function tokenOf(request: NextRequest): string {
  return request.nextUrl.searchParams.get("t") ?? "";
}

/**
 * Page de confirmation. Elle n'écrit RIEN : les analyseurs de liens des messageries ouvrent les liens en GET et
 * désinscriraient tout le monde. La désinscription se fait par POST (bouton ci-dessous, ou un clic Gmail / Yahoo).
 */
export const GET = publicRoute(async function GET(request: NextRequest) {
  const email = verifyUnsubscribeToken(tokenOf(request));
  if (!email) return page("Lien invalide", `<p style="line-height:1.5;">Ce lien de désinscription n'est pas valide. Écrivez-nous à ${escapeHtml(SITE.email)} pour ne plus recevoir nos messages.</p>`, 400);
  return page(
    "Se désinscrire",
    `<p style="line-height:1.5;">Confirmez pour ne plus recevoir de messages de ${escapeHtml(SITE.name)} à l'adresse <strong>${escapeHtml(email)}</strong>.</p>
<form method="post" action="?t=${encodeURIComponent(tokenOf(request))}"><button type="submit" style="margin-top:8px;padding:14px 24px;border:0;border-radius:999px;background:#1f1a17;color:#fff;font-size:15px;font-weight:700;cursor:pointer;">Me désinscrire</button></form>`,
  );
});

/** Désinscription effective (bouton de la page ou « un clic » du client mail, RFC 8058). Idempotente. */
export const POST = publicRoute(async function POST(request: NextRequest) {
  const email = verifyUnsubscribeToken(tokenOf(request));
  if (!email) return page("Lien invalide", `<p>Ce lien de désinscription n'est pas valide.</p>`, 400);
  const limit = await checkRateLimit({ key: `public:prospect-unsubscribe:${email}`, limit: 10, windowMs: 3_600_000 });
  if (!limit.allowed) return page("Trop de demandes", `<p>Réessayez dans quelques minutes.</p>`, 429);
  try {
    // Jeton vérifié : la portée « platform » n'est adoptée que pour inscrire cette adresse dans la liste d'exclusion.
    await runInScope({ kind: "platform", reason: "désinscription prospect (jeton signé)" }, () => suppressEmail(email, "UNSUBSCRIBED"));
  } catch {
    logger.error("désinscription prospect : échec", { route: "prospect-unsubscribe" });
    return page("Erreur", `<p>La désinscription n'a pas pu être enregistrée. Réessayez ou écrivez-nous à ${escapeHtml(SITE.email)}.</p>`, 500);
  }
  return page("Désinscription enregistrée", `<p style="line-height:1.5;">Vous ne recevrez plus de messages de ${escapeHtml(SITE.name)} à cette adresse.</p>`);
});
