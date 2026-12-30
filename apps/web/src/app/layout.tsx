import type { Metadata } from "next";
import "./globals.css";
import { ThemeProvider } from "@/components/theme-provider";
import { GlobalProgressIndicator } from "@/components/global-progress";

export const metadata: Metadata = {
  title: {
    default: "ExamForge – Online Examination Platform",
    template: "%s | ExamForge",
  },
  description: "Commercial-grade online examination, coding assessment, proctoring, and analytics platform.",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/icon.svg", type: "image/svg+xml" },
    ],
    apple: "/apple-icon.png",
  },
  openGraph: {
    title: "ExamForge – Online Examination Platform",
    description: "Secure online examinations, coding assessments, live proctoring, and analytics.",
    type: "website",
    siteName: "ExamForge",
  },
};

const THEME_INIT_SCRIPT = `
(function() {
  try {
    var pref = localStorage.getItem('examforge_theme');
    if (pref !== 'light' && pref !== 'dark' && pref !== 'system') {
      var m = document.cookie.match(/(?:^|; )examforge_theme=([^;]*)/);
      pref = m ? decodeURIComponent(m[1]) : 'system';
    }
    var dark = pref === 'dark' || (pref === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.classList.toggle('dark', dark);
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  } catch (e) {}
})();
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-screen antialiased bg-background text-foreground">
        <ThemeProvider>
          <GlobalProgressIndicator />
          {children}
        </ThemeProvider>
      </body>
    </html>
  );
}
