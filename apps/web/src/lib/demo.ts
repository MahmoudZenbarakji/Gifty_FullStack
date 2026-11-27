/** Local-only demo helpers. Never rendered unless NEXT_PUBLIC_APP_ENV is local or testing. */
export const DEMO_PHONES = [
  { phone: '0911111111', label: 'Demo Customer' },
  { phone: '0922222222', label: 'Layla' },
  { phone: '0933333333', label: 'Omar' },
  { phone: '0944444444', label: 'Nour' },
] as const;

export function isLocalDemoEnv(): boolean {
  const configured = process.env.APP_ENV ?? process.env.NEXT_PUBLIC_APP_ENV;
  const env = configured ?? (process.env.NODE_ENV === 'production' ? 'production' : 'local');
  return env === 'local' || env === 'testing';
}
