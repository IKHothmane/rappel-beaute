import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { createAppleWalletPass } from "@/lib/loyalty/apple-wallet";
import { createGoogleWalletSaveUrl } from "@/lib/loyalty/google-wallet";
import { appleWalletConfigured, googleWalletConfigured } from "@/lib/loyalty/wallet-config";
import { loyaltyCardUrl, requestCardOrigin } from "@/lib/loyalty/public-origin";
import { publicRoute } from "@/lib/http/route-scope";
import { getLoyaltyCardSession } from "@/lib/loyalty/customer-session";
import { resolveWalletChoice, validGoogleWalletSaveLink } from "@/lib/loyalty/wallet-choice";

const TOKEN = /^RBLOY_[A-Z2-9]{8,32}$/;
const privateHeaders = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow" };

function redirect(location: string) {
  return new NextResponse(null, { status: 307, headers: { ...privateHeaders, Location: location } });
}

/** Reçoit une intention d'ajout explicite ; garde l'ancienne URL pour les liens existants. */
export const GET = publicRoute(async function GET(
  request: NextRequest,
  { params }: { params: { token: string } },
) {
  const token = params.token.trim().toUpperCase();
  if (!TOKEN.test(token)) return redirect("https://rappelbeauty.com/fidelite/");
  const fallback = loyaltyCardUrl(token);
  const session = await getLoyaltyCardSession(request, token);
  if (!session) return redirect(fallback);
  const wallet = resolveWalletChoice(request.nextUrl.searchParams.get("wallet"), request.headers.get("user-agent") || "", {
    apple: appleWalletConfigured(), google: googleWalletConfigured(),
  });
  if (!wallet) return redirect(fallback + "?wallet=unavailable");
  try {
    if (wallet === "apple") {
      const pass = await createAppleWalletPass(token, session.customerId);
      if (pass) {
        return new NextResponse(new Uint8Array(pass), {
          headers: {
            ...privateHeaders,
            "Content-Type": "application/vnd.apple.pkpass",
            "Content-Disposition": 'inline; filename="fidelite.pkpass"',
          },
        });
      }
    } else {
      const save = await createGoogleWalletSaveUrl(token, requestCardOrigin(request), session.customerId);
      if (validGoogleWalletSaveLink(save)) return redirect(save);
    }
  } catch {
    // Ne jamais journaliser le jeton client, le JWT Wallet ou des secrets de signature.
    console.error("[loyalty wallet] échec de préparation");
  }
  return redirect(fallback + "?wallet=unavailable");
});
