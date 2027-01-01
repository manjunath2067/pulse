import { cookies } from 'next/headers';
import Dashboard from '@/components/Dashboard';
import { configured, verifySession } from '@/lib/session';
export const dynamic = 'force-dynamic';
export default async function Page() {
  const jar = await cookies();
  const session = verifySession(jar.get('pulse_session')?.value);
  return <Dashboard configured={configured()} signedIn={Boolean(session)} />;
}
