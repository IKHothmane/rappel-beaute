"use client";

import Link from "next/link";
import { BarChart3, CalendarDays, TrendingUp, Users } from "lucide-react";
import { businessTodayIso } from "@/lib/time/business-timezone";
import { mobileRevenueBuckets } from "@/lib/mobile-dashboard";
import type { RevenueDailyPoint, AppointmentAnalytics, StaffAnalyticsRow } from "@/types/analytics";
import { APPOINTMENT_STATUS_LABEL } from "@/modules/appointments/constants";
import { formatMad } from "@/modules/analytics/service";
import type { AnalyticsPeriodPreset } from "@/lib/analytics/period";

type Period = Extract<AnalyticsPeriodPreset, "today"|"week"|"month"|"year">;
const PERIODS = [{key:"today",label:"Jour"},{key:"week",label:"Semaine"},{key:"month",label:"Mois"},{key:"year",label:"Année"}] as const;
type Props = { period: Period; onPeriodChange: (period: Period)=>void; loading:boolean; error:string|null; daily:RevenueDailyPoint[]; revenuePeriod?:{from:string;to:string}; appointments:AppointmentAnalytics|null; staffRows:StaffAnalyticsRow[]; revenueOnly?:boolean };

export function MobileDashboardCharts({period,onPeriodChange,loading,error,daily,revenuePeriod,appointments,staffRows,revenueOnly}:Props) {
  const today = businessTodayIso();
  const bounds = revenuePeriod ? {from:revenuePeriod.from,to:revenuePeriod.to < today ? revenuePeriod.to : today} : undefined;
  const buckets = mobileRevenueBuckets(daily,10,bounds);
  const total = buckets.reduce((sum,b)=>sum+b.revenue,0);
  const min = Math.min(0,...buckets.map(b=>b.revenue));
  const max = Math.max(0,...buckets.map(b=>b.revenue));
  const range = max-min || 1;
  const baseline = max===0 && min===0 ? 100 : max/range * 100;
  const statuses = appointments?.byStatus.filter(row=>row.count>0) ?? [];
  const statusMax = Math.max(1,...statuses.map(row=>row.count));
  const staffMax = Math.max(1,...staffRows.map(row=>row.revenue));
  return (
    <section className="rb-native-charts" aria-label="Graphiques du tableau de bord">
      <div className="rb-mobile-section-heading"><h2>Graphiques</h2><Link href="/analytics/" className="rb-chart-link">Tout voir</Link></div>
      <div className="rb-native-chart-period" role="group" aria-label="Période des graphiques">
        {PERIODS.map(item=><button type="button" key={item.key} aria-pressed={period===item.key} onClick={()=>onPeriodChange(item.key)}>{item.label}</button>)}
      </div>
      {loading ? <p role="status" className="rb-native-chart-card">Chargement des graphiques…</p> : error ? <p className="rb-native-chart-card" role="status">Statistiques indisponibles.</p> : <>
        <article className="rb-native-chart-card">
          <div className="rb-chart-title"><TrendingUp size={19} aria-hidden/><h3>Chiffre d’affaires net</h3></div>
          <strong className="rb-chart-value">{buckets.length ? formatMad(total) : "—"}</strong>
          {buckets.length ? <div className="rb-chart-bars" role="img" aria-label={buckets.map(b=>b.label+" : "+formatMad(b.revenue)).join("; ")}>
            {buckets.map(b=><div className="rb-chart-column" key={b.from} title={b.label+" · "+formatMad(b.revenue)}>
              <div className="rb-chart-track">
                <span className="rb-chart-zero" style={{top:baseline+"%"}}/>
                <span className="rb-chart-bar" data-negative={b.revenue<0 || undefined} style={{top:(b.revenue>=0 ? baseline-100*b.revenue/range : baseline)+"%",height:100*Math.abs(b.revenue)/range+"%"}}/>
              </div><small>{b.label.split("–").map(part=><span key={part} className="block whitespace-nowrap">{part}</span>)}</small>
            </div>)}
          </div> : <p className="rb-chart-empty">Aucune donnée pour cette période.</p>}
          {buckets.length>7 ? <p className="rb-chart-note">Montants regroupés par périodes pour faciliter la lecture.</p>:null}
        </article>
        {revenueOnly ? null : <><article className="rb-native-chart-card">
          <div className="rb-chart-title"><CalendarDays size={19} aria-hidden/><h3>Rendez-vous par statut</h3></div>
          <strong className="rb-chart-value">{appointments?.total ?? "—"} <small>RDV</small></strong>
          {statuses.length ? statuses.map(row=><div className="rb-chart-list-row" key={row.status}>
            <div><span>{APPOINTMENT_STATUS_LABEL[row.status as keyof typeof APPOINTMENT_STATUS_LABEL] ?? row.status}</span><strong>{row.count}</strong></div>
            <div className="rb-chart-meter"><span style={{width:100*row.count/statusMax+"%"}}/></div>
          </div>) : <p className="rb-chart-empty">{appointments ? "Aucun rendez-vous sur la période." : "Données indisponibles."}</p>}
        </article>
        <article className="rb-native-chart-card">
          <div className="rb-chart-title"><Users size={19} aria-hidden/><h3>Performance de l’équipe</h3></div>
          {staffRows.length ? staffRows.slice(0,5).map(row=><div className="rb-chart-list-row" key={row.staffId}>
            <div><span>{row.staffName}</span><strong>{formatMad(row.revenue)}</strong></div>
            <div className="rb-chart-meter"><span style={{width:Math.max(0,100*row.revenue/staffMax)+"%"}}/></div>
          </div>) : <p className="rb-chart-empty">Aucune performance disponible sur cette période.</p>}
        </article></>}
      </>}
      <Link href="/analytics/" className="rb-chart-detail"><BarChart3 size={18} aria-hidden/> Statistiques détaillées</Link>
    </section>
  );
}
