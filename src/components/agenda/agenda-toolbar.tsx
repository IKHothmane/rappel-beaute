"use client";


export type AgendaKpis = {
  todayCount: number;
  confirmed: number;
  pending: number;
  cancelled: number;
  forecast: number;
  secured: number;
  occupancy: number | null;
  starLabel: string | null;
};
