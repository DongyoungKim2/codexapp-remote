import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Codex Remote",
  description: "Remote control panel for Codex-style runs on a Mac mini"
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
              <p className="eyebrow">Mac Mini Operator Panel</p>
              <h1>Codex Remote</h1>
            </div>
            <nav className="nav">
              <a href="/">Projects</a>
              <a href="/runs/new">New Run</a>
            </nav>
          </header>
          <main className="content">{children}</main>
        </div>
      </body>
    </html>
  );
}

