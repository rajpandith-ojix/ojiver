import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Ojiver Control Plane",
  description: "Self-hosted Linux developer environment provisioning and routing",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
