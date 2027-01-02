import type { Metadata, Viewport } from "next";
import { OfflineSession } from "@/offline/OfflineSession";
import { SessionProvider } from "next-auth/react";
import { Fragment } from "react";
import { firebaseEnabled } from "@/lib/runtimeConfig";
import "@radix-ui/themes/styles.css";
import "./globals.css";
import { ScorebookProviders } from "@/components/shared/ScorebookProviders";
import { ShootProvider } from "@/components/shoot/ShootContext";

import { KeyboardViewport } from "@/components/shared/KeyboardViewport";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

export const metadata: Metadata = {
  title: "In The Forest",
  description: "Archery score app",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/favicon.ico?v=2", sizes: "16x16 32x32 48x48", type: "image/x-icon" },
      { url: "/icons/favicon-16.png?v=2", sizes: "16x16", type: "image/png" },
      { url: "/icons/favicon-32.png?v=2", sizes: "32x32", type: "image/png" },
      { url: "/icons/icon-192.png?v=2", sizes: "192x192", type: "image/png" },
    ],
    apple: [
      {
        url: "/icons/apple-touch-icon.png?v=2",
        sizes: "180x180",
        type: "image/png",
      },
    ],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const Provider = firebaseEnabled ? Fragment : SessionProvider;
  return (
    <html lang="en" className="overflow-y-auto">
      <body className="antialiased min-h-full">
        <KeyboardViewport />
        <ScorebookProviders>
          <ShootProvider>
            <Provider>
              <OfflineSession />
              {children}
            </Provider>
          </ShootProvider>
        </ScorebookProviders>
      </body>
    </html>
  );
}
