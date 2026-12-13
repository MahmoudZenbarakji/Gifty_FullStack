import type { NextRequest } from 'next/server';
import { proxyToApi } from '@/lib/bff';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ path: string[] }> };

export async function GET(request: NextRequest, context: Context) {
  return proxyToApi(request, (await context.params).path);
}

export async function POST(request: NextRequest, context: Context) {
  return proxyToApi(request, (await context.params).path);
}

export async function PATCH(request: NextRequest, context: Context) {
  return proxyToApi(request, (await context.params).path);
}
