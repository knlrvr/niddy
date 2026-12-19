import type { Metadata } from 'next';
import { Footer } from '../components/footer';
import { Header } from '../components/header';

export const metadata: Metadata = { title: 'Tackle Shop' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Header />
        <main>{children}</main>
        <Footer />
      </body>
    </html>
  );
}
