import type { Metadata, Viewport } from "next";
import { AppShell } from "@/components/app/AppShell";
import { AppProviders } from "@/components/app/AppProviders";
import "../../metric-cards.css";
import "../../application-utilities.css";
import "./mobile-app.css";
import { PwaProvider } from "@/components/app/pwa-provider";

export const metadata: Metadata = {
  title: {
    default: "Institut · Rappel Beauté",
    template: "%s · Institut",
  },
  robots: { index: false, follow: false },
  manifest: "/app.webmanifest",
  icons: { icon: [{ url: "/pwa/icon-192.png", type: "image/png" }], apple: [{ url: "/pwa/apple-touch-icon.png", sizes: "180x180", type: "image/png" }] },
  appleWebApp: { capable: true, title: "Rappel Beauty", statusBarStyle: "default" },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#faf7f4" };

export default function AppLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <AppProviders>
      <PwaProvider><div className="rb-app-surface"><AppShell>{children}</AppShell></div></PwaProvider>
    </AppProviders>
  );
}
