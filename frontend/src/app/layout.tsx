import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'FolioBrief — Private Document Intelligence & Grounded Q&A',
  description:
    'Private, version-aware document intelligence and grounded RAG workspace with page-level citations and table-preserving PDF parsing.',
  openGraph: {
    title: 'FolioBrief — Private Document Intelligence & Grounded Q&A',
    description:
      'Private, version-aware document intelligence and grounded RAG workspace with page-level citations and table-preserving PDF parsing.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
  },
  icons: {
    icon: '/favicon.svg',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,400;0,9..40,500;0,9..40,600;1,9..40,400&family=JetBrains+Mono:wght@400;500&family=Plus+Jakarta+Sans:wght@500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
