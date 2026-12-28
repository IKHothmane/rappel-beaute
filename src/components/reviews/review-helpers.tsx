import { Star } from "lucide-react";

export type Review = {
  id: string;
  rating: number | null;
  comment: string;
  status: string;
  createdAt: string;
  customerName: string;
  phone?: string;
  serviceName: string;
  reportReason: string | null;
};

export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "C";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
}

export function formatReviewDate(iso: string) {
  return new Date(iso).toLocaleDateString("fr-FR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Africa/Casablanca",
  });
}

export function RatingStars({ rating, size = 14 }: { rating: number; size?: number }) {
  return (
    <div className="flex items-center gap-0.5" aria-label={`${rating} étoiles sur 5`}>
      {Array.from({ length: 5 }, (_, i) => (
        <Star
          key={i}
          size={size}
          className={i < rating ? "text-amber-400" : "text-slate-200"}
          fill={i < rating ? "currentColor" : "none"}
          aria-hidden
        />
      ))}
    </div>
  );
}
