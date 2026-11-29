"use client";

import { useEffect, useMemo, useState } from "react";
import {
  fetchPaymentBreakdown,
  type PaymentBreakdown,
} from "@/components/finance/payment-breakdown";
import { buildPaymentTicket } from "@/components/tickets/build-payment-ticket";
import TicketPrinterAnimation from "@/components/tickets/TicketPrinterAnimation";
import { printBeautyTicket } from "@/components/tickets/print-beauty-ticket";
import { getPaymentSummary } from "@/modules/finance/service";
import type { AppointmentPaymentSummary, PaymentItem } from "@/types/finance";

export function PaymentTicketModal({
  payment,
  orgName,
  onClose,
}: {
  payment: PaymentItem | null;
  orgName: string;
  /** Instantané de la page, volontairement ignoré : le ticket relit toujours l'historique. */
  remaining: AppointmentPaymentSummary | null;
  onClose: () => void;
}) {
  const [breakdown, setBreakdown] = useState<PaymentBreakdown | null>(null);
  const [summary, setSummary] = useState<AppointmentPaymentSummary | null>(null);
  const [loading, setLoading] = useState(Boolean(payment));

  useEffect(() => {
    if (!payment) {
      setBreakdown(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const [detail, summaryRes] = await Promise.all([
          fetchPaymentBreakdown(payment),
          payment.appointmentId
            ? getPaymentSummary(payment.appointmentId).catch(() => null)
            : Promise.resolve(null),
        ]);
        if (cancelled) return;
        setBreakdown(detail);
        setSummary(summaryRes);
      } catch {
        if (!cancelled) {
          setBreakdown({ services: [], soldProducts: [], usedProducts: [] });
          setSummary(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [payment]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const ticket = useMemo(
    () => (payment ? buildPaymentTicket({ payment, breakdown, orgName, summary }) : null),
    [breakdown, orgName, payment, summary],
  );

  if (!payment || !ticket) return null;

  return (
    <div className="fixed inset-0 z-[80] !m-0 flex items-center justify-center bg-ink/55 p-3 sm:p-4 print:static print:inset-auto print:bg-transparent print:p-0">
      <div
        className="absolute inset-0 print:hidden"
        role="presentation"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Ticket ${ticket.ticketNumber}`}
        className="no-scrollbar relative z-10 flex max-h-[calc(95dvh/0.8)] w-full max-w-[760px] flex-col items-center overflow-y-auto print:max-h-none"
      >
        {loading ? (
          <p className="text-center text-sm text-white/80">Préparation du ticket…</p>
        ) : (
          <TicketPrinterAnimation
            key={`${ticket.ticketNumber}-${ticket.lines.length}-${ticket.total}`}
            mode="payment"
            ticket={ticket}
            onPrint={printBeautyTicket}
            onClose={onClose}
          />
        )}
      </div>
    </div>
  );
}
