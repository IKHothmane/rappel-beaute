"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  MessageCircle,
  Phone,
  PieChart,
  CalendarPlus,
  Users,
  CalendarCheck,
  Star,
  Wallet,
} from "lucide-react";
import { useCurrentUser } from "@/components/auth/session-provider";
import { canAccessNav, canWriteFeatureLimited } from "@/lib/rbac";
import { usePlanFeatures } from "@/components/subscriptions/plan-features-provider";
import { appointmentWhatsappMessage, whatsappHref } from "@/components/customers/customers-helpers";
import type { AgendaView, Appointment, AppointmentStatus } from "@/types/appointment";
import type { CustomerDetail } from "@/types/customer";
import type { StaffAgendaContext } from "@/types/staff";
import type { OrganizationClosureItem } from "@/types/planning";
import {
  AGENDA_OPEN_HOUR,
  APPOINTMENT_STATUS_LABEL,
  STATUS_TRANSITIONS,
} from "@/modules/appointments/constants";
import { getAvailableSlots, getWeekDates } from "@/modules/appointments/availability";
import { formatMad } from "@/modules/analytics/service";
import { getCustomer } from "@/modules/customers/service";
import { listWaitingList } from "@/modules/waiting-list/service";
import { agendaAppointmentSurface, staffColor } from "@/components/agenda/staff-colors";
import { useStaffPalette } from "@/components/agenda/staff-color-provider";
import { AppointmentPayBadge } from "@/components/agenda/appointment-pay-badge";
import { GoogleCalendarConnect } from "@/components/agenda/google-calendar-connect";
import { AgendaTutorial } from "@/components/agenda/agenda-tutorial";
import { cn } from "@/lib/utils";
import type { AgendaKpis } from "@/components/agenda/agenda-toolbar";

type StaffOption = { id: string; name: string; role?: string | null };

type AgendaMobileProps = {
  date: Date;
  view: AgendaView;
  onViewChange: (v: AgendaView) => void;
  onSelectDate: (d: Date) => void;
  staffFilter: string;
  onStaffFilter: (id: string) => void;
  staffOptions: StaffOption[];
  staffContexts: StaffAgendaContext[];
  appointments: Appointment[];
  allAppointments: Appointment[];
  closures: OrganizationClosureItem[];
  kpis: AgendaKpis;
  whatsappConnected: boolean | null;
  onAppointmentClick: (id: string) => void;
  onCreate: (seed?: { startAt: string; endAt: string; staffId?: string }) => void;
  onStatusChange: (id: string, status: AppointmentStatus) => void;
  /** Ouvre le formulaire en mode démonstration (aucune écriture) pendant la visite guidée. */
  onTutorialCreate: () => void;
  onTutorialClose: () => void;
};

const MOBILE_VIEWS: { id: AgendaView; label: string }[] = [
  { id: "day", label: "Jour" },
  { id: "3days", label: "3 jours" },
  { id: "week", label: "Semaine" },
];

function sameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function timeLabel(iso: string) {
  return new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
}

function atHour(day: Date, h: number, m = 0) {
  const d = new Date(day);
  d.setHours(h, m, 0, 0);
  return d;
}

function overlaps(a0: Date, a1: Date, b0: Date, b1: Date) {
  return a0 < b1 && a1 > b0;
}

function statusTone(apt: Appointment) {
  const start = new Date(apt.startAt);
  const soon = start.getTime() - Date.now() < 2 * 60 * 60 * 1000 && start.getTime() > Date.now();
  if (apt.status === "IN_PROGRESS") return { label: "En cours", className: "text-gold", pulse: false };
  if (apt.status === "PENDING") return { label: "En attente", className: "text-gold", pulse: true };
  if (soon && (apt.status === "CONFIRMED" || apt.status === "ARRIVED")) {
    return { label: "Arrivée imminente", className: "text-gold", pulse: true };
  }
  if (apt.status === "COMPLETED") {
    return { label: APPOINTMENT_STATUS_LABEL[apt.status], className: "text-[#7434B4]", pulse: false };
  }
  if (apt.status === "CONFIRMED" || apt.status === "ARRIVED") {
    return { label: APPOINTMENT_STATUS_LABEL[apt.status], className: "text-emerald-700", pulse: false };
  }
  return { label: APPOINTMENT_STATUS_LABEL[apt.status], className: "text-ink/45", pulse: false };
}

export function AgendaMobile({
  date,
  view,
  onViewChange,
  onSelectDate,
  staffFilter,
  onStaffFilter,
  staffOptions,
  staffContexts,
  appointments,
  allAppointments,
  closures,
  kpis,
  whatsappConnected,
  onAppointmentClick,
  onCreate,
  onStatusChange,
  onTutorialCreate,
  onTutorialClose,
}: AgendaMobileProps) {
  const palette = useStaffPalette();
  const user = useCurrentUser();
  const {isNavBlocked} = usePlanFeatures();
  const canCreate = canWriteFeatureLimited(user.role,"agenda") && !isNavBlocked("agenda");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [customer, setCustomer] = useState<CustomerDetail | null>(null);
  const [waitingCount, setWaitingCount] = useState(0);

  const ribbonDates = useMemo(() => {
    if (view === "3days") {
      return [0, 1, 2].map((i) => {
        const d = new Date(date);
        d.setDate(date.getDate() + i);
        return d;
      });
    }
    return getWeekDates(date);
  }, [view, date]);

  const visibleAppts = useMemo(() => [...appointments]
    .filter(a=>a.status !== "CANCELLED")
    .sort((a,b)=>new Date(a.startAt).getTime()-new Date(b.startAt).getTime()),[appointments]);
  const dayAppts = useMemo(()=>visibleAppts.filter(a=>sameDay(new Date(a.startAt),date)),[visibleAppts,date]);
  const isOverview = view === "3days" || view === "week";

  const dayStaffCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const apt of allAppointments) {
      if (apt.status === "CANCELLED" || !sameDay(new Date(apt.startAt), date)) continue;
      map[apt.staffId] = (map[apt.staffId] ?? 0) + 1;
    }
    return map;
  }, [allAppointments, date]);

  const countsByDay = useMemo(() => {
    const map: Record<string, number> = {};
    for (const apt of allAppointments) {
      if (apt.status === "CANCELLED") continue;
      const key = new Date(apt.startAt).toDateString();
      map[key] = (map[key] ?? 0) + 1;
    }
    return map;
  }, [allAppointments]);

  const starKey = useMemo(() => {
    let max = 0;
    let key: string | null = null;
    for (const d of getWeekDates(date)) {
      const k = d.toDateString();
      const n = countsByDay[k] ?? 0;
      if (n > max) {
        max = n;
        key = k;
      }
    }
    return max > 0 ? key : null;
  }, [date, countsByDay]);

  useEffect(() => {
    if (!expandedId) {
      setCustomer(null);
      return;
    }
    const apt = visibleAppts.find((a) => a.id === expandedId);
    if (!apt) return;
    let cancelled = false;
    getCustomer(apt.customerId)
      .then((res) => {
        if (!cancelled) setCustomer(res.customer);
      })
      .catch(() => {
        if (!cancelled) setCustomer(null);
      });
    return () => {
      cancelled = true;
    };
  }, [expandedId, visibleAppts]);

  useEffect(() => {
    listWaitingList({ status: "WAITING" })
      .then((res) => setWaitingCount(res.items.length))
      .catch(() => setWaitingCount(0));
  }, []);

  const firstStaff = staffFilter === "ALL" ? staffOptions[0] : staffOptions.find(s=>s.id===staffFilter);
  const firstCtx = staffContexts.find((c) => c.id === firstStaff?.id);
  const lateSlot = useMemo(() => {
    if (!firstStaff) return null;
    const slots = getAvailableSlots(allAppointments, {
      date,
      staffId: firstStaff.id,
      durationMinutes: 60,
      staffContext: firstCtx,
    }).filter((s) => {
      if (!s.available || s.time < "17:00") return false;
      const [h,m] = s.time.split(":").map(Number);
      const start = atHour(date,h,m);
      const end = new Date(start.getTime()+60*60_000);
      return !closures.some(c=>overlaps(new Date(c.startAt),new Date(c.endAt),start,end));
    });
    return slots[0]?.time ?? null;
  }, [allAppointments, date, firstStaff, firstCtx, closures]);

  function seedAt(h: number, m: number) {
    const start = atHour(date, h, m);
    const end = new Date(start.getTime() + 60 * 60_000);
    onCreate({ startAt: start.toISOString(), endAt: end.toISOString(), ...(staffFilter!=="ALL"?{staffId:staffFilter}:{}) });
  }

  const dateLine = useMemo(() => {
    const cap = (value: string) => value.replace(/^\p{L}/u, (letter) => letter.toUpperCase());
    if (view === "week") {
      const days = getWeekDates(date);
      const from = days[0].toLocaleDateString("fr-FR", { day: "numeric", month: "long", ...(days[0].getFullYear() !== days[6].getFullYear() ? { year: "numeric" as const } : {}) });
      const to = days[6].toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
      return `Semaine du ${from} au ${to}`;
    }
    if (view === "3days") {
      const end = new Date(date);
      end.setDate(date.getDate() + 2);
      const from = date.toLocaleDateString("fr-FR", { day: "numeric", month: "long", ...(date.getFullYear() !== end.getFullYear() ? { year: "numeric" as const } : {}) });
      const to = end.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
      return `Du ${from} au ${to}`;
    }
    return cap(date.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" }));
  }, [view, date]);

  const occ = kpis.occupancy ?? 0;
  const dateInput = `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
  const selectDay = (day:Date) => { onSelectDate(day); onViewChange("day"); setExpandedId(null); };
  const shiftDay = (delta:number) => {const next=new Date(date);next.setDate(date.getDate()+delta);onSelectDate(next);setExpandedId(null);};

  return (
    <div className="rb-mobile-agenda rb-native-agenda flex flex-col lg:hidden">
      <section className="flex flex-col gap-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 data-agenda-tour="intro" className="rb-mobile-page-title text-ink">Agenda</h1>
            </div>
            <p className="mt-1 flex items-center gap-1 text-[13px] text-ink/50">
              <CalendarDays size={14} className="text-gold" />
              {dateLine}
            </p>
          </div>
          <button type="button" className="rb-agenda-today" onClick={()=>selectDay(new Date())}>Aujourd’hui</button>
        </div>
        {canCreate ? <button type="button" data-agenda-tour="create" className="rb-mobile-fab rb-agenda-create" onClick={()=>seedAt(AGENDA_OPEN_HOUR,30)}><CalendarPlus size={21} aria-hidden/><span className="max-lg:sr-only">Nouveau rendez-vous</span></button> : null}
      </section>

      <section className="flex flex-col gap-2">
        <div role="group" aria-label="Vue de l’agenda" className="rb-mobile-segment flex p-1 text-sm font-semibold">
          {MOBILE_VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              onClick={() => onViewChange(v.id)}
              aria-pressed={view === v.id || (view === "month" && v.id === "day")}
              className={cn(
                "rb-mobile-segment-button min-h-11 flex-1 rounded-xl py-1.5 text-center transition",
                view === v.id || (view === "month" && v.id === "day")
                  ? "rb-mobile-segment-active font-bold text-white shadow-sm"
                  : "text-ink/45",
              )}
            >
              {v.label}
            </button>
          ))}
        </div>

        <div className="rb-agenda-date-picker">
          <label htmlFor="rb-agenda-date">Choisir une date</label>
          <input id="rb-agenda-date" type="date" value={dateInput} onChange={e=>{if(!e.target.value)return;const [y,m,d]=e.target.value.split("-").map(Number);onSelectDate(new Date(y,m-1,d,12));setExpandedId(null);}}/>
        </div>
        <div data-agenda-tour="dates" className="rb-agenda-ribbon">
          <button type="button" className="rb-date-arrow" aria-label="Période précédente" onClick={()=>shiftDay(view==="3days"?-3:view==="week"?-7:-1)}><ChevronLeft size={18} aria-hidden /></button>
          <div className="rb-ribbon-days">
          {ribbonDates.map((d) => {
            const selected = sameDay(d, date);
            const today = sameDay(d, new Date());
            const count = countsByDay[d.toDateString()] ?? 0;
            const dow = d.getDay();
            const anyoneWorks = staffContexts.some((s) => s.schedules.some((sch) => sch.dayOfWeek === dow && sch.active));
            const orgClosed = closures.some((c) => {
              const s = new Date(c.startAt);
              const e = new Date(c.endAt);
              return overlaps(s, e, atHour(d, 8), atHour(d, 20));
            });
            const closed = orgClosed || (!anyoneWorks && count === 0 && staffContexts.length > 0);
            const star = d.toDateString() === starKey && !today;
            return (
              <button
                key={d.toISOString()}
                type="button"
                onClick={() => {onSelectDate(d);setExpandedId(null);}}
                aria-label={d.toLocaleDateString("fr-FR",{weekday:"long",day:"numeric",month:"long"}) + ", " + count + " rendez-vous"}
                aria-pressed={selected}
                className={cn(
                  "rb-ribbon-day flex min-w-0 flex-1 flex-col items-center justify-center rounded-xl",
                  selected ? "rb-mobile-segment-active text-white shadow-md" : "text-ink",
                  !selected && star && "rb-ribbon-busy",
                )}
              >
                <span className="text-[10px] font-semibold capitalize">
                  {d.toLocaleDateString("fr-FR", { weekday: "short" }).replace(".", "")}
                </span>
                <span className="text-base font-bold leading-tight">
                  {d.getDate()}
                </span>
                <span className={cn("mt-0.5 text-[9px] leading-tight", selected ? "font-semibold text-white" : "text-ink/55")}>
                  {today && selected
                    ? "Auj."
                    : closed
                      ? "Fermé"
                      : star
                        ? "Chargé"
                        : count > 0
                          ? `${count} RDV`
                          : "—"}
                </span>
              </button>
            );
          })}
          </div>
          <button type="button" className="rb-date-arrow" aria-label="Période suivante" onClick={()=>shiftDay(view==="3days"?3:view==="week"?7:1)}><ChevronRight size={18} aria-hidden /></button>
        </div>

        <div data-agenda-tour="filters" className="rb-agenda-staff-filter">
          <Users size={19} aria-hidden />
          <div><label htmlFor="rb-agenda-staff">Équipe</label>
            <select id="rb-agenda-staff" className="!min-h-11" value={staffFilter} onChange={e=>{onStaffFilter(e.target.value);setExpandedId(null);}}>
              <option value="ALL">Toute l’équipe ({staffOptions.length})</option>
              {staffOptions.map(s=><option key={s.id} value={s.id}>{s.name} · {dayStaffCounts[s.id] ?? 0} RDV le jour sélectionné</option>)}
            </select>
          </div>
        </div>
      </section>

      {isOverview ? (
        <section className="rb-agenda-overview" aria-label="Planning de la période">
          <div className="rb-mobile-section-heading"><h2>{view==="week"?"Cette semaine":"Les 3 jours"}</h2><span className="text-xs text-ink/70">{visibleAppts.length} rendez-vous</span></div>
          {ribbonDates.map(day=>{
            const rows=visibleAppts.filter(a=>sameDay(new Date(a.startAt),day));
            return <article className={cn("rb-agenda-day-group",rows.length===0&&"rb-agenda-day-group-empty")} key={day.toDateString()}>
              <button type="button" className="rb-agenda-day-group-header" onClick={()=>selectDay(day)}>
                <span className={cn("rb-agenda-day-number",sameDay(day,new Date())&&"rb-agenda-day-today")}><strong>{day.getDate()}</strong><small>{day.toLocaleDateString("fr-FR",{month:"short"})}</small></span>
                <span className="rb-agenda-day-label"><strong>{day.toLocaleDateString("fr-FR",{weekday:"long"})}</strong><small>{rows.length} rendez-vous</small></span>
                <span className="rb-agenda-open-day">Voir le jour <ChevronRight size={16} aria-hidden/></span>
              </button>
              {rows.length ? <div className="rb-agenda-day-rows">
                {rows.slice(0,3).map(apt=><button key={apt.id} type="button" className="rb-agenda-mini-row" onClick={()=>onAppointmentClick(apt.id)}>
                  <span className={cn("rb-agenda-mini-line",staffColor(apt.staffId,palette).bar)} aria-hidden/>
                  <time dateTime={apt.startAt}>{timeLabel(apt.startAt)}</time>
                  <span className="rb-agenda-mini-copy"><strong>{apt.customerName.trim()||"Cliente"}</strong><small>{apt.serviceName} · {apt.staffName}</small></span>
                  <span className={cn("rb-agenda-mini-status",statusTone(apt).className)}>{statusTone(apt).label}</span>
                </button>)}
                {rows.length>3?<button type="button" className="rb-agenda-more" onClick={()=>selectDay(day)}>Voir les {rows.length-3} autres rendez-vous</button>:null}
              </div>:null}
            </article>;
          })}
        </section>
      ) : (
      <section className="rb-agenda-timeline flex flex-col gap-3" aria-label="Rendez-vous du jour">
        <div className="rb-mobile-section-heading"><h2>{sameDay(date, new Date()) ? "Aujourd’hui" : date.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "short" })}</h2><span className="text-xs text-ink/70">{dayAppts.length} rendez-vous</span></div>
        {dayAppts.length === 0 ? (
          <div className="rb-agenda-empty">
            <CalendarCheck size={27} aria-hidden/>
            <strong>Aucun rendez-vous</strong>
            <span>Pour ce jour et cette sélection.</span>
            {canCreate ? <button type="button" className="rb-agenda-empty-action" onClick={()=>seedAt(AGENDA_OPEN_HOUR,30)}>Planifier un rendez-vous</button>:null}
          </div>
        ) : (
          dayAppts.map((apt) => (
          <MobileAptRow
            key={apt.id}
            apt={apt}
            expanded={expandedId === apt.id}
            customer={expandedId === apt.id ? customer : null}
            onToggle={() => setExpandedId((id) => (id === apt.id ? null : apt.id))}
            onOpenDetail={() => onAppointmentClick(apt.id)}
            onStatusChange={onStatusChange}
            canEdit={canCreate}
          />
          ))
        )}

        {canCreate && lateSlot && firstStaff ? (
          <div className="flex items-start gap-2">
            <div className="w-12 shrink-0 pt-1 text-right text-[11px] font-bold text-ink/35">{lateSlot}</div>
            <div className="flex flex-1 flex-col gap-1.5 rounded-xl bg-[#FFF1F6] p-3">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1 text-[11px] font-bold text-gold">
                  <CalendarPlus size={14} />
                  Créneau libre
                </span>
                {waitingCount > 0 ? (
                  <span className="text-[10px] font-bold uppercase text-primary">Liste d&apos;attente</span>
                ) : null}
              </div>
              <p className="text-[13px] text-ink">
                {lateSlot} disponible pour <strong>{firstStaff.name.split(" ")[0]}</strong>.
                {waitingCount > 0 ? ` ${waitingCount} demande${waitingCount > 1 ? "s" : ""} en liste d'attente.` : ""}
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  className="rb-btn-accent min-h-11 rounded-lg bg-primary px-3 py-1 text-xs font-semibold text-white"
                  onClick={() => {
                    const [h, m] = lateSlot.split(":").map(Number);
                    const start = atHour(date, h, m);
                    onCreate({
                      startAt: start.toISOString(),
                      endAt: new Date(start.getTime() + 60 * 60_000).toISOString(),
                      staffId: firstStaff.id,
                    });
                  }}
                >
                  Proposer ce créneau
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </section>
      )}
      <section className="rb-agenda-metrics flex flex-col gap-3">
        <h2 className="rb-mobile-section-heading">Indicateurs et actions</h2>
        <div className="grid grid-cols-2 gap-2">
          <div className="rb-mobile-card flex flex-col justify-between p-3">
            <div className="flex items-center justify-between text-ink/45">
              <span className="text-[11px] font-bold uppercase tracking-wider">RDV du jour</span>
              <CalendarDays size={16} className="text-primary" />
            </div>
            <div className="mt-1">
              <p className="flex items-baseline gap-1">
                <span className="text-[22px] font-extrabold text-ink">{kpis.todayCount}</span>
                <span className="text-[11px] text-ink/45">soins</span>
              </p>
              <p className="mt-0.5 text-[11px] text-ink/50">
                <span className="font-semibold text-primary">{kpis.confirmed} conf.</span>
                {" · "}
                <span className="font-semibold text-gold">{kpis.pending} att.</span>
                {" · "}
                <span>{kpis.cancelled} ann.</span>
              </p>
            </div>
          </div>
          <div className="rb-mobile-card flex flex-col justify-between p-3">
            <div className="flex items-center justify-between text-ink/45">
              <span className="text-[11px] font-bold uppercase tracking-wider">CA prévisionnel</span>
              <span className="text-[11px] font-bold text-gold">MAD</span>
            </div>
            <div className="mt-1">
              <p className="text-[22px] font-extrabold text-primary">{kpis.forecast.toLocaleString("fr-MA")}</p>
              <p className="truncate text-[11px] text-ink/50">
                Sécurisé : <span className="font-semibold text-ink">{formatMad(kpis.secured)}</span>
              </p>
            </div>
          </div>
          <div className="rb-mobile-card col-span-2 flex items-center justify-between p-3">
            <div className="flex items-center gap-2">
              <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#FBF4F6] text-primary">
                <PieChart size={14} />
              </div>
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-ink/45">
                  Taux d&apos;occupation
                </span>
                <div className="flex items-baseline gap-2">
                  <span className="whitespace-nowrap text-lg font-bold text-ink">{kpis.occupancy != null ? `${kpis.occupancy} %` : "—"}</span>
                  {kpis.starLabel ? (
                    <span className="flex items-center gap-0.5 text-[11px] font-semibold text-gold">
                      <Star size={12} className="fill-gold" />
                      {kpis.starLabel}
                    </span>
                  ) : null}
                </div>
              </div>
            </div>
            <div className="h-2 w-24 overflow-hidden rounded-full bg-[#F0DDE9]">
              <div className="h-full rounded-full bg-primary" style={{ width: `${occ}%` }} />
            </div>
          </div>
          <div className="col-span-2 flex flex-col gap-2 sm:flex-row">
            <AgendaTutorial onOpenCreate={onTutorialCreate} onCloseCreate={onTutorialClose} className="absolute" />
            <GoogleCalendarConnect className="h-11 w-full max-w-none justify-center rounded-xl bg-white shadow-sm" />
          </div>
        </div>
      </section>
    </div>
  );
}

function MobileAptRow({
  apt,
  expanded,
  customer,
  onToggle,
  onOpenDetail,
  onStatusChange,
  canEdit,
}: {
  apt: Appointment;
  expanded: boolean;
  customer: CustomerDetail | null;
  onToggle: () => void;
  onOpenDetail: () => void;
  onStatusChange: (id: string, status: AppointmentStatus) => void;
  canEdit: boolean;
}) {
  const user = useCurrentUser();
  const palette = useStaffPalette();
  const color = staffColor(apt.staffId, palette);
  const muted = apt.status === "CANCELLED" || apt.status === "NO_SHOW";
  const surface = agendaAppointmentSurface(color, muted, apt.status);
  const tone = statusTone(apt);
  const phone = customer?.id === apt.customerId ? customer.phone?.trim() ?? "" : "";
  const noShows = customer?.noShowCount ?? 0;
  const vip = customer?.segment === "VIP";
  const visits = customer?.visits ?? 0;
  const isNew = customer?.status === "NEW" || visits <= 1;
  const transitions = canEdit ? STATUS_TRANSITIONS[apt.status] ?? [] : [];
  const canCash = canAccessNav(user.role, "cash-register");
  const firstName = apt.customerName.trim().split(/\s+/)[0] || "Cliente";
  const waHref = whatsappHref(
    phone,
    firstName,
    appointmentWhatsappMessage({
      firstName,
      orgName: user.orgName,
      serviceName: apt.serviceName,
      startAt: apt.startAt,
    }),
  );

  return (
    <div className="rb-timeline-row flex items-start gap-2">
      <div className="rb-timeline-time flex w-12 shrink-0 flex-col items-end pt-2">
        <span className={cn("text-[11px] font-bold", expanded ? "text-primary" : "text-ink")}>
          {timeLabel(apt.startAt)}
        </span>
        <span className="text-[11px] text-ink/35">{timeLabel(apt.endAt)}</span>
      </div>
      <div
        className={cn(
          "rb-timeline-card relative flex min-w-0 flex-1 flex-col gap-2 overflow-hidden rounded-2xl border p-3 pl-4",
          surface.fill,
          surface.border,
          expanded && "ring-2 ring-primary/20 shadow-md",
        )}
      >
        <span className={cn("absolute inset-y-0 left-0 w-1.5", surface.bar)} />
        <button type="button" className="rb-agenda-appointment-button" aria-expanded={expanded} onClick={onToggle}>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={cn("text-[18px] font-bold leading-6 text-ink", muted && "line-through")}>
                {apt.customerName.trim() || "Cliente"}
              </span>
              {vip ? (
                <span className="rounded-full bg-[#FFF1D6] px-2 py-0.5 text-[10px] font-bold text-gold">VIP</span>
              ) : visits >= 8 ? (
                <span className="rounded-full bg-[#FFF1F6] px-2 py-0.5 text-[10px] font-bold text-primary">
                  Fidèle ({visits}v)
                </span>
              ) : isNew && customer ? (
                <span className="rounded-full bg-[#FFF1D6] px-2 py-0.5 text-[10px] font-bold text-gold">Nouveau</span>
              ) : null}
            </div>
            <p className="text-[13px] text-ink/50">{apt.serviceName}</p>
          </div>
          <div className="rb-agenda-appointment-price">
            <p className="text-sm font-extrabold text-primary">{apt.price.toLocaleString("fr-MA")} MAD</p>
            <div className="mt-1 flex justify-end">
              <AppointmentPayBadge appointment={apt} />
            </div>
            <p className={cn("mt-0.5 flex items-center justify-end gap-1 text-[11px] font-semibold", tone.className)}>
              <span className={cn("h-1.5 w-1.5 rounded-full bg-current", tone.pulse && "animate-pulse")} />
              {tone.label}
            </p>
          </div>
        </button>
        <div className="rb-agenda-appointment-footer">
          <span className="flex items-center gap-1 text-ink">
            <span className={cn("h-2 w-2 rounded-full", staffColor(apt.staffId, palette).bar)} />
            {apt.staffName.split(" ")[0]}
            {apt.resourceName ? ` · ${apt.resourceName}` : ""}
          </span>
          <span className="flex items-center gap-2">
            {transitions.includes("ARRIVED") ? (
              <button
                type="button"
                className="min-h-11 font-bold text-primary"
                onClick={() => onStatusChange(apt.id, "ARRIVED")}
              >
                Notifier arrivée
              </button>
            ) : null}
            {transitions.includes("COMPLETED") ? (
              <button
                type="button"
                className="min-h-11 font-bold text-primary"
                onClick={() => onStatusChange(apt.id, "COMPLETED")}
              >
                Terminer
              </button>
            ) : null}
          </span>
        </div>

        {expanded ? (
          <div className="flex flex-col gap-2 rounded-lg bg-[#F6E3EF] p-2">
            {noShows >= 2 ? (
              <div>
                <p className="flex items-center gap-1.5 text-[11px] font-bold text-red-600">
                  <AlertTriangle size={14} />
                  Risque no-show
                </p>
                <p className="text-[12px] text-ink/60">
                  {noShows} absence{noShows > 1 ? "s" : ""} recensée{noShows > 1 ? "s" : ""}
                  {customer?.noShowRisk === "REQUIRE_DEPOSIT" ? " — un acompte est recommandé." : "."}
                </p>
              </div>
            ) : null}
            {phone ? (
              <a href={`tel:${phone}`} className="flex min-h-11 items-center gap-1 text-[13px] text-ink">
                <Phone size={13} className="text-ink/40" />
                {phone}
              </a>
            ) : null}
            <div className="grid grid-cols-2 gap-1.5">
              {waHref ? (
                <a
                  href={waHref}
                  target="_blank"
                  rel="noreferrer"
                  className={cn("flex h-11 items-center justify-center gap-1.5 rounded-lg bg-[#25D366] text-[11px] font-bold text-white", !canCash && apt.paymentState !== "paid" && "col-span-2")}
                >
                  <MessageCircle size={16} aria-hidden />
                  WhatsApp
                </a>
              ) : null}
              {apt.paymentState === "paid" ? (
                <span className="flex h-11 items-center justify-center gap-1.5 rounded-lg bg-emerald-50 text-[11px] font-bold text-emerald-800">
                  Payé
                </span>
              ) : canCash ? (
                <Link
                  href={`/cash-register/?appointmentId=${apt.id}`}
                  className="rb-btn-accent flex h-11 items-center justify-center gap-1.5 rounded-lg bg-primary text-[11px] font-bold text-white"
                >
                  <Wallet size={16} />
                  {apt.paymentState === "partial" ? "Encaisser le reste" : "Encaisser"}
                </Link>
              ) : null}
            </div>
            {!waHref ? (
              <p className="text-center text-[11px] text-ink/65">Numéro indisponible pour l’envoi manuel.</p>
            ) : null}
            <button type="button" className="min-h-11 rounded-lg bg-white text-center text-xs font-semibold text-primary" onClick={onOpenDetail}>
              Fiche complète
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
