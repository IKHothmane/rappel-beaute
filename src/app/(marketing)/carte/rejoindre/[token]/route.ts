import { NextResponse, type NextRequest } from "next/server";
import { isPlaceholderPhone, previewJoinQr } from "@/lib/loyalty/join-qr";
import { applyLoyaltySession, resolveLoyaltyJoinSession } from "@/lib/loyalty/customer-session";
import { publicRoute } from "@/lib/http/route-scope";
import { appleWalletConfigured, googleWalletConfigured } from "@/lib/loyalty/wallet-config";
import { availableWallets } from "@/lib/loyalty/wallet-choice";
import { directEnrollPage, enrollmentPage, INVALID_QR_PAGE, PROGRAM_DISABLED_PAGE, TECHNICAL_ERROR_PAGE } from "./join-pages";

function page(body: string, status: number) {
  return new NextResponse(body, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

export const GET = publicRoute(async function GET(
  request: NextRequest,
  { params }: { params: { token: string } },
) {
  const token = params.token.trim().toUpperCase();
  try {
    const institute = await previewJoinQr(token);
    if (!institute) return page(INVALID_QR_PAGE, 404);

    const session = await resolveLoyaltyJoinSession(request, institute.organizationId);
    // Carte sans informations (numéro provisoire) : le scan ouvre d'abord le formulaire, pas la carte.
    if (session && !isPlaceholderPhone(session.phone)) {
      const response = new NextResponse(null, {
        status: 307,
        headers: {
          Location: `/carte/${encodeURIComponent(session.cardToken)}/`,
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
        },
      });
      applyLoyaltySession(response, institute.organizationId, session);
      return response;
    }
    if (!institute.active) return page(PROGRAM_DISABLED_PAGE, 400);
    // Récupération d’une carte existante : toujours validée par l’équipe, jamais par le numéro seul.
    if (request.nextUrl.searchParams.get("mode") === "recover") {
      return page(enrollmentPage({ token, organizationName: institute.organizationName }), 200);
    }
    const wallets = availableWallets(request.headers.get("user-agent") || "", {
      apple: appleWalletConfigured(), google: googleWalletConfigured(),
    });
    return page(directEnrollPage({ token, organizationName: institute.organizationName, wallets }), 200);
  } catch (error) {
    console.error("[GET /carte/rejoindre]", error);
    return page(TECHNICAL_ERROR_PAGE, 500);
  }
});
