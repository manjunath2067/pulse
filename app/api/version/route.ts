import { NextResponse } from 'next/server';
import { getBuildVersion, NO_STORE_HEADERS } from '@/lib/buildVersion';

export const dynamic = 'force-dynamic';

// Polled by the client to detect a newer deployment than the page it is
// running. Must never be cached, or the check itself goes stale.
export async function GET() {
  return NextResponse.json(
    { version: getBuildVersion() },
    { headers: NO_STORE_HEADERS },
  );
}
