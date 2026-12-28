import type { Metadata } from "next";
import Link from "next/link";
import { Clock3, CircleCheck } from "lucide-react";

export const metadata: Metadata = { robots: { index: false, follow: false } };
import { resolveOrganizationBySlug } from "@/lib/db/public-booking";
import { getAppointmentById } from "@/lib/db/appointments";
import { formatBookingDate, formatBookingTime, formatMad } from "@/modules/public-booking/service";
import { scopedPage } from "@/lib/http/route-scope";

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ id?: string }>;
};

export default scopedPage("public", async function BookingConfirmationPage({ params, searchParams }: Props) {
  const { slug } = await params;
  const { id } = await searchParams;
  const org = await resolveOrganizationBySlug(slug);

  if (!org || !id) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-paper px-6 text-center text-sm">
        Confirmation introuvable.
      </div>
    );
  }

  const apt = await getAppointmentById(id, org.id, { readOnly: true });
  const awaitingDeposit = apt?.depositState === "AWAITING";

  return (
    <div className="min-h-screen bg-paper px-4 py-10">
      <div className="mx-auto max-w-md surface p-6 text-center">
        <div className="flex justify-center">{awaitingDeposit ? <Clock3 size={34} className="text-amber-700" aria-hidden /> : <CircleCheck size={34} className="text-emerald-700" aria-hidden />}</div>
        <h1 className="mt-2 font-display text-2xl font-semibold">
          {awaitingDeposit ? "Demande enregistrée" : "Rendez-vous confirmé"}
        </h1>
        {apt ? (
          <>
            <p className="mt-4 text-sm">
              {apt.serviceName} avec {apt.staffName}
            </p>
            <p className="text-sm font-medium">
              {formatBookingDate(apt.startAt)} à {formatBookingTime(apt.startAt)}
            </p>
            <p className="font-mono text-sm text-ink/55">{formatMad(apt.price)}</p>
            {awaitingDeposit && apt.deposit ? (
              <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-left text-xs text-amber-900">
                Acompte : {formatMad(apt.deposit)}. L&apos;institut vous confirmera après
                encaissement hors ligne (espèces, carte, virement…). Aucun paiement en ligne.
              </p>
            ) : null}
            <p className="mt-2 text-xs text-ink/45">{org.name}</p>
          </>
        ) : (
          <p className="mt-4 text-sm text-ink/60">Référence : {id}</p>
        )}
        <div className="mt-6 flex flex-col gap-2 text-sm">
          <Link href={`/book/${slug}/reschedule/?id=${id}`} className="text-primary max-lg:flex max-lg:min-h-11 max-lg:items-center max-lg:justify-center">
            Reprogrammer
          </Link>
          <Link href={`/book/${slug}/cancel/?id=${id}`} className="text-red-600 max-lg:flex max-lg:min-h-11 max-lg:items-center max-lg:justify-center">
            Annuler
          </Link>
          <Link href={`/book/${slug}/`} className="text-ink/45 max-lg:flex max-lg:min-h-11 max-lg:items-center max-lg:justify-center">
            Nouvelle réservation
          </Link>
        </div>
      </div>
    </div>
  );
});
