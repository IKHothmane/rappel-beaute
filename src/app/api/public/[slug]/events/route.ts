import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  resolveOrganizationBySlug,
  resolvePublicServiceRef,
  resolvePublicStaffRef,
} from "@/lib/db/public-booking";
import { recordPublicBookingEvent } from "@/lib/db/public-booking-events";
import { consumeDimensions, RATE_POLICIES } from "@/lib/rate-limit";
import { readPublicJson } from "@/lib/public-booking/body";
import { clientIp } from "@/lib/public-booking/validation";
import { publicRoute } from "@/lib/http/route-scope";

type Ctx = { params: Promise<{ slug: string }> };

export const POST = publicRoute(async function POST(request: NextRequest, context: Ctx) {
  const { slug } = await context.params;
  const ip = clientIp(request);
  const rl = await consumeDimensions([
    { key: `public:events:${ip}`, ...RATE_POLICIES.availability },
  ]);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Trop de requêtes." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSec ?? 60) } },
    );
  }

  // Les événements de vue sont minuscules : plafond de lecture 4 Ko.
  const read = await readPublicJson(request, 4 * 1024);
  if (!read.ok) return read.response;
  const raw = read.body;
  const text = (value: unknown, max: number): string | null | undefined =>
    value == null || value === "" ? null : typeof value === "string" && value.length <= max ? value : undefined;
  const source = text(raw.source, 40);
  const service = text(raw.service, 100);
  const staff = text(raw.staff, 100);
  if (raw.eventType !== "VIEW" || source === undefined || service === undefined || staff === undefined) {
    return NextResponse.json({ error: "Type d'événement invalide." }, { status: 400 });
  }
  const body = { source, service, staff };

  try {
    const org = await resolveOrganizationBySlug(slug);
    if (!org) {
      return NextResponse.json({ error: "Institut introuvable." }, { status: 404 });
    }

    let serviceId: string | null = null;
    let staffId: string | null = null;

    if (body.service) {
      const svc = await resolvePublicServiceRef(org.id, body.service);
      if (!svc) {
        return NextResponse.json({ error: "Service introuvable." }, { status: 404 });
      }
      serviceId = svc.id;
    }

    if (body.staff) {
      const st = await resolvePublicStaffRef(org.id, body.staff, serviceId);
      if (!st) {
        return NextResponse.json({ error: "Employée introuvable." }, { status: 404 });
      }
      staffId = st.id;
    }

    await recordPublicBookingEvent({
      organizationId: org.id,
      eventType: "VIEW",
      source: body.source ?? null,
      serviceId,
      staffId,
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[POST /api/public/[slug]/events]", error);
    return NextResponse.json({ error: "Erreur." }, { status: 500 });
  }
});
