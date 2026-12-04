import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  requireFeatureRead,
  requireFeatureWrite,
  stripOrganizationId,
} from "@/lib/auth/api-guard";
import { enforceCreateAppointment } from "@/lib/subscriptions/guards";
import {
  createAppointmentRow,
  isExclusionViolation,
  listAppointmentsByOrg,
} from "@/lib/db/appointments";
import { assertAppointmentBookable } from "@/lib/db/planning";
import { assertResourceBookable } from "@/lib/db/resources";
import { canSetAppointmentPricing } from "@/lib/rbac";
import { validateCreateAppointmentBody } from "@/lib/validation/appointment";
import { tenantRoute } from "@/lib/http/route-scope";

function resourceBookingError(error: unknown) {
  if (!(error instanceof Error)) return null;
  const map: Record<string, string> = {
    RESOURCE_NOT_FOUND: "Ressource introuvable.",
    RESOURCE_INACTIVE: "Cette ressource est désactivée.",
    RESOURCE_NOT_ALLOWED: "Cette ressource n'est pas autorisée pour ce service.",
    RESOURCE_MAINTENANCE: "Cette ressource est en maintenance sur ce créneau.",
  };
  return map[error.message] ?? null;
}

function availabilityError(error: unknown) {
  if (!(error instanceof Error) || error.message !== "AVAILABILITY_CONFLICT") return null;
  const conflicts = (error as Error & { conflicts?: string[] }).conflicts;
  return conflicts?.length
    ? conflicts.join(" ")
    : "Créneau hors disponibilité (horaires, pause, congé ou fermeture).";
}

export const GET = tenantRoute(async function GET(request: NextRequest) {
  const auth = await requireFeatureRead(request, "agenda");
  if (!auth.ok) return auth.response;

  try {
    const sp = request.nextUrl.searchParams;
    const fromRaw = sp.get("from");
    const toRaw = sp.get("to");
    const from = fromRaw ? new Date(fromRaw) : undefined;
    const to = toRaw ? new Date(toRaw) : undefined;
    const range =
      (from && !Number.isNaN(from.getTime())) || (to && !Number.isNaN(to.getTime()))
        ? { from, to }
        : undefined;
    const appointments = await listAppointmentsByOrg(auth.session.organizationId, range);
    return NextResponse.json(appointments);
  } catch (error) {
    console.error("[GET /api/appointments]", error);
    return NextResponse.json(
      { error: "Impossible de charger les rendez-vous." },
      { status: 500 },
    );
  }
});

export const POST = tenantRoute(async function POST(request: NextRequest) {
  const auth = await requireFeatureWrite(request, "agenda");
  if (!auth.ok) return auth.response;

  const limitAuth = await enforceCreateAppointment(request);
  if (!limitAuth.ok) return limitAuth.response;

  try {
    const rawBody: unknown = await request.json().catch(() => null);
    if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
      return NextResponse.json({ error: "Données invalides." }, { status: 400 });
    }
    // Champs inattendus ignorés ; types et bornes vérifiés avant toute lecture en base.
    const validated = validateCreateAppointmentBody(
      stripOrganizationId(rawBody as Record<string, unknown>),
    );
    if (!validated.ok) {
      return NextResponse.json(
        { error: "Données invalides.", details: validated.errors },
        { status: 400 },
      );
    }
    const body = validated.data as typeof validated.data & {
      customerId: string;
      serviceId: string;
      startAt: string;
      endAt: string;
    };

    await assertAppointmentBookable({
      organizationId: auth.session.organizationId,
      staffId: body.staffId,
      resourceId: body.resourceId,
      startAt: body.startAt,
      endAt: body.endAt,
    });

    if (body.resourceId) {
      await assertResourceBookable({
        organizationId: auth.session.organizationId,
        resourceId: body.resourceId,
        serviceId: body.serviceId,
        startAt: new Date(body.startAt),
        endAt: new Date(body.endAt),
      });
    }

    // Prix et acompte libres : OWNER/MANAGER seulement ; sinon le prix vient du catalogue.
    const appointment = await createAppointmentRow(auth.session.organizationId, body, {
      allowCustomPricing: canSetAppointmentPricing(auth.session.role),
      actor: {
        id: auth.session.id,
        name: `${auth.session.firstName} ${auth.session.lastName}`.trim(),
      },
    });
    return NextResponse.json(appointment, { status: 201 });
  } catch (error) {
    if (isExclusionViolation(error)) {
      return NextResponse.json(
        {
          error:
            "Créneau indisponible : chevauchement détecté par PostgreSQL (EXCLUDE).",
        },
        { status: 409 },
      );
    }
    const availMsg = availabilityError(error);
    if (availMsg) {
      return NextResponse.json({ error: availMsg }, { status: 409 });
    }
    const resourceMsg = resourceBookingError(error);
    if (resourceMsg) {
      return NextResponse.json({ error: resourceMsg }, { status: 409 });
    }
    if (error instanceof Error && error.message === "REFERENCE_NOT_FOUND") {
      return NextResponse.json(
        { error: "Cliente, service, employée ou ressource introuvable." },
        { status: 400 },
      );
    }
    console.error("[POST /api/appointments]", error);
    return NextResponse.json(
      { error: "Impossible de créer le rendez-vous." },
      { status: 500 },
    );
  }
});
