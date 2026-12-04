import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  requireFeatureRead,
  requireFeatureWrite,
  requireFeatureWriteLimited,
  stripOrganizationId,
} from "@/lib/auth/api-guard";
import {
  adjustLoyaltyPoints,
  createPackage,
  createReward,
  getOrCreateLoyaltyProgram,
  listLoyaltyLeaderboard,
  listPackages,
  redeemReward,
  updateLoyaltyProgram,
} from "@/lib/db/loyalty";
import { listVisitCards } from "@/lib/loyalty/cards";
import { syncLoyaltyPromoCodes } from "@/lib/loyalty/validation";
import { canRedeemLoyalty, canWriteLoyalty } from "@/lib/rbac";
import {
  validateAdjustment,
  validateCreatePackage,
  validateCreateReward,
  validateRedeem,
  validateUpdateProgram,
} from "@/lib/validation/loyalty";
import { tenantRoute } from "@/lib/http/route-scope";

const PIN_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_PIN_IDS = 20;
/** Taille maximale de la liste de cartes pour les rôles limités (STAFF/CASHIER). */
const LIMITED_VISIT_CARDS_MAX = 100;

/** Valide `limit` et `pin` (liste séparée par virgules) ; valeurs invalides ignorées, jamais concaténées en SQL. */
function parseVisitCardsQuery(url: URL): { limit?: number; pinIds: string[] } {
  const rawLimit = url.searchParams.get("limit");
  const parsedLimit = rawLimit && /^\d{1,5}$/.test(rawLimit) ? Number(rawLimit) : undefined;
  const limit = parsedLimit === undefined ? undefined : Math.min(1000, Math.max(1, parsedLimit));
  const pinIds: string[] = [];
  for (const part of (url.searchParams.get("pin") ?? "").split(",")) {
    const id = part.trim();
    if (!PIN_ID_PATTERN.test(id) || pinIds.includes(id)) continue;
    pinIds.push(id);
    if (pinIds.length >= MAX_PIN_IDS) break;
  }
  return { limit, pinIds };
}

export const GET = tenantRoute(async function GET(request: NextRequest) {
  const auth = await requireFeatureRead(request, "loyalty");
  if (!auth.ok) return auth.response;

  try {
    const url = new URL(request.url);
    const view = url.searchParams.get("view") || "dashboard";

    if (view === "packages") {
      const customerId = url.searchParams.get("customerId") || undefined;
      const status = url.searchParams.get("status") || undefined;
      const packages = await listPackages(auth.session.organizationId, {
        customerId,
        status: status || undefined,
      });
      return NextResponse.json({ data: packages });
    }

    if (view === "program") {
      const program = await getOrCreateLoyaltyProgram(auth.session.organizationId);
      return NextResponse.json(program);
    }

    await syncLoyaltyPromoCodes(auth.session.organizationId);
    const data = await listLoyaltyLeaderboard(auth.session.organizationId);
    const { limit, pinIds } = parseVisitCardsQuery(url);
    // Le jeton public ouvre la carte de la cliente : réservé aux rôles qui gèrent la fidélité.
    // Les rôles limités (STAFF/CASHIER) ont une page plus petite et gardent cardCode / promoCode.
    const canSeeTokens = canWriteLoyalty(auth.session.role);
    const { cards: visitCards, total: visitCardsTotal } = await listVisitCards(
      auth.session.organizationId,
      {
        limit,
        pinIds,
        includePublicToken: canSeeTokens,
        maxLimit: canSeeTokens ? undefined : LIMITED_VISIT_CARDS_MAX,
      },
    );
    return NextResponse.json({ ...data, visitCards, visitCardsTotal });
  } catch (error) {
    console.error("[GET /api/loyalty]", error);
    return NextResponse.json({ error: "Impossible de charger la fidélité." }, { status: 500 });
  }
});

export const POST = tenantRoute(async function POST(request: NextRequest) {
  const auth = await requireFeatureWriteLimited(request, "loyalty");
  if (!auth.ok) return auth.response;

  try {
    const raw = stripOrganizationId((await request.json()) as Record<string, unknown>);
    const actor = {
      id: auth.session.id,
      name: `${auth.session.firstName} ${auth.session.lastName}`.trim(),
    };

    if (raw.action === "redeem") {
      if (!canRedeemLoyalty(auth.session.role)) {
        return NextResponse.json({ error: "Accès refusé." }, { status: 403 });
      }
      const validated = validateRedeem(raw);
      if (!validated.ok) {
        return NextResponse.json(
          { error: "Données invalides.", details: validated.errors },
          { status: 400 },
        );
      }
      const result = await redeemReward(
        auth.session.organizationId,
        validated.data,
        actor,
      );
      return NextResponse.json(result, { status: 201 });
    }

    if (raw.action === "adjust") {
      if (!canWriteLoyalty(auth.session.role)) {
        return NextResponse.json({ error: "Accès refusé." }, { status: 403 });
      }
      const validated = validateAdjustment(raw);
      if (!validated.ok) {
        return NextResponse.json(
          { error: "Données invalides.", details: validated.errors },
          { status: 400 },
        );
      }
      const account = await adjustLoyaltyPoints(
        auth.session.organizationId,
        validated.data.customerId,
        validated.data.points,
        validated.data.reason,
        actor,
      );
      return NextResponse.json(account);
    }

    if (raw.action === "createReward") {
      if (!canWriteLoyalty(auth.session.role)) {
        return NextResponse.json({ error: "Accès refusé." }, { status: 403 });
      }
      const validated = validateCreateReward(raw);
      if (!validated.ok) {
        return NextResponse.json(
          { error: "Données invalides.", details: validated.errors },
          { status: 400 },
        );
      }
      const reward = await createReward(
        auth.session.organizationId,
        validated.data,
        actor,
      );
      return NextResponse.json(reward, { status: 201 });
    }

    if (raw.action === "createPackage") {
      if (!canWriteLoyalty(auth.session.role)) {
        return NextResponse.json({ error: "Accès refusé." }, { status: 403 });
      }
      const validated = validateCreatePackage(raw);
      if (!validated.ok) {
        return NextResponse.json(
          { error: "Données invalides.", details: validated.errors },
          { status: 400 },
        );
      }
      const pkg = await createPackage(
        auth.session.organizationId,
        validated.data,
        actor,
      );
      return NextResponse.json(pkg, { status: 201 });
    }

    if (raw.action === "updateProgram") {
      const write = await requireFeatureWrite(request, "loyalty");
      if (!write.ok) return write.response;
      if (!canWriteLoyalty(auth.session.role)) {
        return NextResponse.json({ error: "Accès refusé." }, { status: 403 });
      }
      const validated = validateUpdateProgram(raw);
      if (!validated.ok) {
        return NextResponse.json(
          { error: "Données invalides.", details: validated.errors },
          { status: 400 },
        );
      }
      const program = await updateLoyaltyProgram(
        auth.session.organizationId,
        validated.data,
        actor,
      );
      return NextResponse.json(program);
    }

    return NextResponse.json({ error: "Action inconnue." }, { status: 400 });
  } catch (error) {
    if (error instanceof Error) {
      const map: Record<string, [string, number]> = {
        INSUFFICIENT_POINTS: ["Solde points insuffisant.", 400],
        REWARD_NOT_FOUND: ["Récompense introuvable.", 404],
        REWARD_INACTIVE: ["Récompense inactive.", 400],
        REWARD_EXHAUSTED: ["Récompense épuisée.", 400],
        // Cliente, rendez-vous ou service absent ou d'un autre institut : même réponse, aucune écriture.
        REFERENCE_NOT_FOUND: ["Référence introuvable.", 404],
      };
      const hit = map[error.message];
      if (hit) return NextResponse.json({ error: hit[0] }, { status: hit[1] });
    }
    console.error("[POST /api/loyalty]", error);
    return NextResponse.json({ error: "Impossible d'exécuter l'action." }, { status: 500 });
  }
});
