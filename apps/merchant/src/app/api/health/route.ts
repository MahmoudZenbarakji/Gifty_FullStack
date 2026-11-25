import { NextResponse } from 'next/server';

export function GET() {
  return NextResponse.json({
    status: 'ok',
    surface: 'merchant',
    realm: 'merchant_staff',
    appEnv: process.env.NEXT_PUBLIC_APP_ENV ?? 'local',
    timestamp: new Date().toISOString(),
  });
}
