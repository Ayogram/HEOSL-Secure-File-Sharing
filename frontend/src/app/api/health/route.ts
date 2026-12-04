import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/server/supabase';

export const runtime = 'nodejs';

export async function GET() {
  try {
    const supabase = getSupabaseAdmin();
    const { error } = await supabase.from('users').select('id', { count: 'exact', head: true });
    if (error) throw error;
    return NextResponse.json({
      status: 'healthy',
      service: 'heosl-fileshare-vercel',
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      {
        status: 'degraded',
        error: err instanceof Error ? err.message : 'Database check failed',
      },
      { status: 503 },
    );
  }
}
