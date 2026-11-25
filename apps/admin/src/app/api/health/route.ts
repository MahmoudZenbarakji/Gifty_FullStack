import { NextResponse } from 'next/server';

export function GET() {
  return NextResponse.json({
    status: 'ok',
    surface: 'admin',
    realm: 'company_admin',
    appEnv: process.env.NEXT_PUBLIC_APP_ENV ?? 'local',
    timestamp: new Date().toISOString(),
  });
}
