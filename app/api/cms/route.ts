import { NextResponse } from 'next/server';
import { getCmsData, isVercelKVConfigured } from '@/lib/cms';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  try {
    const cms = await getCmsData();
    return NextResponse.json(cms, {
      status: 200,
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
        'Surrogate-Control': 'no-store',
        'X-CMS-Mode': isVercelKVConfigured() ? 'direct-kv' : 'direct-local',
      },
    });
  } catch (error: any) {
    console.error('[/api/cms] GET error:', error);
    return NextResponse.json(
      { error: error.message || 'Failed to load CMS data' },
      { status: 500 }
    );
  }
}
