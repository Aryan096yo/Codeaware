import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Codeaware - Codebase Intelligence & RAG",
  description: "Grounded AI search and chat across your code repositories",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark h-full">
      <body className="h-full bg-zinc-950 text-zinc-100 antialiased overflow-hidden">
        {children}
      </body>
    </html>
  );
}
