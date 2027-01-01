import type { Metadata } from 'next';
import { Sora, Manrope } from 'next/font/google';
import './globals.css';
const sora = Sora({ subsets: ['latin'], variable: '--font-sora' });
const manrope = Manrope({ subsets: ['latin'], variable: '--font-manrope' });
export const metadata: Metadata = { title: 'Pulse — Athlete Dashboard', description: 'Private athlete insights from Google Health' };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en" className={`${sora.variable} ${manrope.variable}`}><body>{children}</body></html>;
}
