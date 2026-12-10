import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import AppShell from "@/components/app-shell";
import GlassBackdrop from "@/components/glass-backdrop";
import { RestaurantBrandingProvider } from "@/components/restaurant-branding-context";
import { RestaurantThemeProvider } from "@/components/restaurant-theme-context";
import DialogViewportPositioner from "@/components/popup-anchor-tracker";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Restaurant OS · Management System",
  description: "Restaurant Management System",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full">
        <GlassBackdrop />
        <div className="relative z-[1] min-h-screen">
          <RestaurantBrandingProvider>
            <RestaurantThemeProvider>
            <DialogViewportPositioner />
            <AppShell>{children}</AppShell>
            </RestaurantThemeProvider>
          </RestaurantBrandingProvider>
        </div>
      </body>
    </html>
  );
}
