import type { Metadata } from "next"
import "./globals.css"

export const metadata: Metadata = {
  title: "EzDub",
  description: "Local dubbing studio — separate voices, record takes, export your dub.",
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="antialiased">{children}</body>
    </html>
  )
}
