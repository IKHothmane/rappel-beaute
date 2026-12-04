import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  requirePosRead,
  requirePosWrite,
  stripOrganizationId,
} from "@/lib/auth/api-guard";
import { createPosSale, getPosSalesKpis, listPosSales } from "@/lib/db/pos";
import type { PaymentMethod } from "@/types/finance";
import { isSelectablePaymentMethod } from "@/types/finance";
import { ID_MAX_LENGTH, KEY_MAX_LENGTH, isAbsent, readMoney, readText } from "@/lib/validation/money";
import { tenantRoute } from "@/lib/http/route-scope";

const MAX_POS_LINES = 100;
const MAX_POS_QUANTITY = 100_000;

const ERROR_MAP: Record<string, { status: number; message: string }> = {
  EMPTY_CART: { status: 400, message: "Panier vide." },
  IDEMPOTENCY_REQUIRED: { status: 400, message: "Clé d'idempotence requise." },
  INVALID_LINE: { status: 400, message: "Ligne panier invalide." },
  ONLINE_NOT_ALLOWED: { status: 400, message: "Paiement en ligne non disponible." },
  NO_OPEN_SESSION: { status: 409, message: "Ouvrez la caisse pour encaisser en espèces." },
  CUSTOMER_NOT_FOUND: { status: 404, message: "Cliente introuvable." },
  APPOINTMENT_NOT_FOUND: { status: 404, message: "Rendez-vous introuvable." },
  PRODUCT_NOT_FOUND: { status: 404, message: "Produit introuvable ou non vendable." },
  PRODUCT_NO_PRICE: { status: 400, message: "Produit sans prix de vente." },
  INSUFFICIENT_STOCK: { status: 409, message: "Stock insuffisant." },
  INVALID_TOTAL: { status: 400, message: "Total invalide." },
  DISCOUNT_NOT_ALLOWED: {
    status: 403,
    message: "Remise non autorisée pour votre rôle — validation OWNER/MANAGER requise.",
  },
};

export const GET = tenantRoute(async function GET(request: NextRequest) {
  const auth = await requirePosRead(request);
  if (!auth.ok) return auth.response;
  try {
    const sp = request.nextUrl.searchParams;
    const filters = {
      from: sp.get("from") ?? undefined,
      to: sp.get("to") ?? undefined,
      soldById: sp.get("soldById") ?? undefined,
      paymentMethod: sp.get("paymentMethod") ?? undefined,
      status: sp.get("status") ?? undefined,
      customerId: sp.get("customerId") ?? undefined,
      appointmentId: sp.get("appointmentId") ?? undefined,
      paymentId: sp.get("paymentId") ?? undefined,
      search: sp.get("search") ?? undefined,
      limit: sp.get("limit") ? Number(sp.get("limit")) : 50,
    };
    const [data, kpis] = await Promise.all([
      listPosSales(auth.session.organizationId, filters),
      getPosSalesKpis(auth.session.organizationId, filters),
    ]);
    return NextResponse.json({ data, kpis });
  } catch (error) {
    console.error("[GET /api/pos/sales]", error);
    return NextResponse.json({ error: "Erreur liste." }, { status: 500 });
  }
});

export const POST = tenantRoute(async function POST(request: NextRequest) {
  const auth = await requirePosWrite(request);
  if (!auth.ok) return auth.response;

  try {
    const raw = stripOrganizationId((await request.json()) as Record<string, unknown>);
    const methodRaw = String(raw.paymentMethod ?? "");
    if (!isSelectablePaymentMethod(methodRaw)) {
      return NextResponse.json({ error: "Moyen de paiement invalide." }, { status: 400 });
    }
    const method: PaymentMethod = methodRaw;

    const linesRaw = Array.isArray(raw.lines) ? raw.lines : [];
    if (linesRaw.length > MAX_POS_LINES) {
      return NextResponse.json({ error: "Panier trop volumineux." }, { status: 400 });
    }
    const lines = linesRaw.map((l) => {
      const item = (l && typeof l === "object" ? l : {}) as Record<string, unknown>;
      return {
        productId: String(item.productId ?? ""),
        quantity: Number(item.quantity),
      };
    });
    if (lines.some((l) => l.productId.length > ID_MAX_LENGTH || l.quantity > MAX_POS_QUANTITY)) {
      return NextResponse.json({ error: "Ligne panier invalide." }, { status: 400 });
    }

    // Remise : montant fini, positif ou nul, arrondi à 2 décimales et plafonné (le serveur la limite
    // en plus au sous-total).
    const discountTotal = isAbsent(raw.discountTotal) ? 0 : readMoney(raw.discountTotal);
    if (discountTotal === undefined) {
      return NextResponse.json({ error: "Remise invalide." }, { status: 400 });
    }
    const idempotencyKey = String(raw.idempotencyKey ?? "");
    const customerIdRaw = raw.customerId ? String(raw.customerId) : null;
    const appointmentIdRaw = raw.appointmentId ? String(raw.appointmentId) : null;
    if (
      idempotencyKey.length > KEY_MAX_LENGTH ||
      (customerIdRaw?.length ?? 0) > ID_MAX_LENGTH ||
      (appointmentIdRaw?.length ?? 0) > ID_MAX_LENGTH
    ) {
      return NextResponse.json({ error: "Données invalides." }, { status: 400 });
    }

    const sale = await createPosSale(
      auth.session.organizationId,
      {
        lines,
        paymentMethod: method,
        customerId: customerIdRaw,
        appointmentId: appointmentIdRaw,
        discountTotal,
        notes: readText(raw.notes) ?? null,
        idempotencyKey,
      },
      {
        id: auth.session.id,
        name: `${auth.session.firstName} ${auth.session.lastName}`.trim(),
        role: auth.session.role,
      },
    );
    return NextResponse.json(sale, { status: 201 });
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    const mapped = ERROR_MAP[code];
    if (mapped) {
      return NextResponse.json({ error: mapped.message }, { status: mapped.status });
    }
    console.error("[POST /api/pos/sales]", error);
    return NextResponse.json({ error: "Erreur vente POS." }, { status: 500 });
  }
});
