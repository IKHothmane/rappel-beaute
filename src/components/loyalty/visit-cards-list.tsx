
export type VisitCardRow = {
  id: string;
  customerId: string;
  customerName: string;
  phone: string | null;
  publicToken?: string;
  visits: number;
  visitsPerReward: number;
  createdAt: string;
  lastActivityAt?: string;
  lastVisitAt?: string | null;
  cardCode?: string;
  promoCode?: string | null;
};
