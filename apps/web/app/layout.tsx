import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Codex Remote",
  description: "Thin web client for the Codex app runtime on a Mac mini"
};

export default function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>
        <div className="shell">
          <header className="topbar">
            <div>
              <p className="eyebrow">Mac Mini Thin Client</p>
              <h1>Codex Remote</h1>
            </div>
            <nav className="nav">
              <a href="/">Home</a>
              <a href="/threads/new">New thread</a>
            </nav>
          </header>
          <main className="content">{children}</main>
        </div>
      </body>
    </html>
  );
}
