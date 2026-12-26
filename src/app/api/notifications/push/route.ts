import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireAppSession } from "@/lib/auth/api-guard";
import { checkAuthPostOrigin } from "@/lib/http/json-same-origin";
import { tenantRoute } from "@/lib/http/route-scope";
import { readPublicJson, PUSH_BODY_MAX_BYTES } from "@/lib/public-booking/body";
import { consumeDimensions, identityHash } from "@/lib/rate-limit";
import { validPushEndpoint } from "@/lib/push/eligibility";
import { vapidPublicConfig } from "@/lib/push/vapid";
import { disableStaffPush, eligibleStaffPushSession, enableStaffPush, getStaffPushSubscription, parseStaffSubscription, sendStaffPush } from "@/lib/push/staff-push";

export const POST = tenantRoute(async function POST(request: NextRequest) {
  const csrf = checkAuthPostOrigin(request);
  if (csrf) return csrf;
  const auth = await requireAppSession(request);
  if (!auth.ok) return auth.response;
  const read = await readPublicJson(request, PUSH_BODY_MAX_BYTES);
  if (!read.ok) return read.response;
  const { body } = read;
  const limited = await consumeDimensions([
    { key: `staff-push:${identityHash(auth.session.id)}`, limit: 30, windowMs: 60 * 60 * 1000, sensitivity: "sensitive" },
  ]);
  if (!limited.allowed) return NextResponse.json({error:"Trop de tentatives."},{status:429});
  const config = vapidPublicConfig();
  if (body.action === "config") {
    return NextResponse.json({ ...config, eligible: eligibleStaffPushSession(auth.session) });
  }
  if (!validPushEndpoint(body.endpoint)) return NextResponse.json({error:"Abonnement invalide."},{status:400});
  const endpoint = body.endpoint;
  try {
    if (body.action === "disable") {
      await disableStaffPush(auth.session,endpoint);
      return NextResponse.json({enabled:false});
    }
    if (body.action === "status") {
      return NextResponse.json({enabled: Boolean(await getStaffPushSubscription(auth.session,endpoint))});
    }
    if (!config.configured) return NextResponse.json({error:"Notifications système indisponibles."},{status:503});
    if (!eligibleStaffPushSession(auth.session)) return NextResponse.json({error:"Reconnectez-vous en conservant votre session."},{status:403});
    if (body.action === "enable") {
      const input = parseStaffSubscription(body);
      if (!input) return NextResponse.json({error:"Abonnement invalide."},{status:400});
      const enabled = await enableStaffPush(auth.session,input);
      return enabled ? NextResponse.json({enabled:true}) :
        NextResponse.json({error:"Cet appareil est déjà associé à un compte ou la limite est atteinte."},{status:409});
    }
    if (body.action === "test") {
      const sub = await getStaffPushSubscription(auth.session,endpoint);
      if (!sub) return NextResponse.json({error:"Activez les notifications sur cet appareil."},{status:409});
      const outcome = await sendStaffPush(sub,true);
      if (outcome === "gone") await disableStaffPush(auth.session,endpoint);
      return outcome === "sent" ? NextResponse.json({sent:true}) : NextResponse.json({error:"Le service push ne répond pas. Réessayez plus tard."},{status:502});
    }
    return NextResponse.json({error:"Action invalide."},{status:400});
  } catch (error) {
    if ((error as {code?:string}).code === "42501" || (error as {code?:string}).code === "23505")
      return NextResponse.json({error:"Cet appareil est déjà associé à un compte."},{status:409});
    // Do not log subscriptions, endpoints or browser keys.
    return NextResponse.json({error:"Notifications système indisponibles."},{status:503});
  }
});
