import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  requireFeatureRead,
  requireFeatureWrite,
  stripOrganizationId,
} from "@/lib/auth/api-guard";
import {
  issueInvoiceFromAppointment,
  listInvoices,
} from "@/lib/db/invoices";
import {
  parseInvoiceListQuery,
  validateCreateFromAppointment,
} from "@/lib/validation/invoice";
import { canManageInvoiceAdjustments } from "@/lib/rbac";
import { tenantRoute } from "@/lib/http/route-scope";

export const GET = tenantRoute(async function GET(request: NextRequest) {
  const auth = await requireFeatureRead(request, "cash-register", "invoices");
  if (!auth.ok) return auth.response;

  try {
    const q = parseInvoiceListQuery(new URL(request.url).searchParams);
    if (q.invalidDate) {
      return NextResponse.json({ error: "Dates invalides." }, { status: 400 });
    }
    const { items, total, kpis } = await listInvoices(auth.session.organizationId, {
      ...q,
      search: q.search || undefined,
    });
    return NextResponse.json({
      data: items,
      pagination: {
        page: q.page,
        limit: q.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / q.limit)),
      },
      kpis,
    });
  } catch (error) {
    console.error("[GET /api/invoices]", error);
    return NextResponse.json({ error: "Impossible de charger les factures." }, { status: 500 });
  }
});

export const POST = tenantRoute(async function POST(request: NextRequest) {
  const auth = await requireFeatureWrite(request, "cash-register", "invoices");
  if (!auth.ok) return auth.response;

  try {
    const raw = stripOrganizationId((await request.json()) as Record<string, unknown>);
    const validated = validateCreateFromAppointment(raw);
    if (!validated.ok) {
      return NextResponse.json(
        { error: "Données invalides.", details: validated.errors },
        { status: 400 },
      );
    }
    // Remise manuelle (hors promotion enregistrée) : OWNER/MANAGER seulement.
    if (
      (validated.data.discountTotal ?? 0) > 0 &&
      !canManageInvoiceAdjustments(auth.session.role)
    ) {
      return NextResponse.json(
        { error: "Remise manuelle réservée aux responsables." },
        { status: 403 },
      );
    }
    const result = await issueInvoiceFromAppointment(
      auth.session.organizationId,
      validated.data,
      auth.session.id,
    );
    return NextResponse.json(result, { status: result.created ? 201 : 200 });
  } catch (error) {
    if (error instanceof Error && error.message === "APPOINTMENT_NOT_FOUND") {
      return NextResponse.json({ error: "Rendez-vous introuvable." }, { status: 404 });
    }
    const promoErrors: Record<string, string> = {
      PROMO_INACTIVE: "Cette promotion n'est plus active.",
      PROMO_NOT_STARTED: "Cette promotion n'est pas encore valable.",
      PROMO_EXPIRED: "Cette promotion a expiré.",
      PROMO_SERVICE_MISMATCH: "Cette promotion ne s'applique pas à cette prestation.",
      PROMO_MIN_AMOUNT: "Le montant est trop bas pour cette promotion.",
      PROMO_MAX_USES: "Cette promotion a atteint son nombre d'utilisations.",
      PROMO_MAX_PER_CUSTOMER: "Cette cliente a déjà utilisé cette promotion.",
      PROMO_WEEKDAY: "Cette promotion n'est pas valable aujourd'hui.",
      PROMO_TIME: "Cette promotion n'est pas valable à cette heure.",
      PROMO_CUSTOMER_MISMATCH: "Cette promotion est réservée à une autre cliente.",
      PROMO_CATEGORY_MISMATCH: "Cette promotion ne s'applique pas à cette catégorie.",
    };
    if (error instanceof Error && promoErrors[error.message]) {
      return NextResponse.json({ error: promoErrors[error.message] }, { status: 400 });
    }
    console.error("[POST /api/invoices]", error);
    return NextResponse.json({ error: "Impossible de créer la facture." }, { status: 500 });
  }
});
