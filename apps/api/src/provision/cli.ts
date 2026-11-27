import { parseArgs } from 'node:util';
import os from 'node:os';
import { createDatabase } from '@gifty/db';
import { loadAppConfig } from '../config/app-config';
import {
  ADMIN_ROLES,
  MERCHANT_ROLES,
  PARTNER_ROLES,
  provisionAdmin,
  provisionMerchant,
  provisionMerchantStaff,
  provisionPartner,
  provisionPartnerStaff,
  provisionProduct,
  type AdminRole,
  type IssuedCredentials,
  type MerchantRole,
  type PartnerRole,
} from './provision';

const USAGE = `GIFTY production provisioning

Usage: node apps/api/dist/provision/cli.js <command> [options]

Commands:
  admin           --email --name --role <${ADMIN_ROLES.join('|')}> [--reset]
  merchant        --slug --legal-name --name-ar --name-en --branch-code --branch-name-ar --branch-name-en --city
                  [--commission-bps <0-9999>]
  merchant-staff  --merchant --email --name --role <${MERCHANT_ROLES.join('|')}> [--branch-code] [--reset]
  product         --merchant --name-ar --name-en --fixed-amounts <minor,minor,...> --min <minor> --max <minor>
                  [--validity-days 365] [--allow-custom]
  partner         --slug --legal-name --name-ar --name-en --daily-limit <minor> --total-limit <minor>
                  --shop-code --shop-name-ar --shop-name-en --city --address [--hours "09:00-20:00"] [--commission-bps <0-9999>]
  partner-staff   --partner --email --name --role <${PARTNER_ROLES.join('|')}> --shop-code [--reset]

Amounts are SYP minor units (1 SYP = 100). Credentials are printed ONCE; store them in a password manager.
`;

function need(values: Record<string, string | boolean | undefined>, key: string): string {
  const value = values[key];
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`Missing required option --${key}`);
  }
  return value;
}

function optionalInt(value: string | boolean | undefined): number | undefined {
  if (typeof value !== 'string') return undefined;
  if (!/^\d{1,5}$/.test(value)) throw new Error(`Invalid integer: ${value}`);
  return Number(value);
}

function oneOf<T extends string>(value: string, allowed: readonly T[], label: string): T {
  if (!(allowed as readonly string[]).includes(value)) {
    throw new Error(`Invalid ${label} "${value}"; expected one of: ${allowed.join(', ')}`);
  }
  return value as T;
}

function printCredentials(creds: IssuedCredentials): void {
  console.log(creds.created ? 'User created.' : 'Credentials rotated.');
  console.log(`  email    : ${creds.email}`);
  console.log(`  role     : ${creds.role}`);
  console.log(`  password : ${creds.password}`);
  console.log(`  TOTP     : ${creds.totpSecret}`);
  console.log(`  otpauth  : ${creds.otpauthUri}`);
  console.log('Shown once. Add the TOTP secret to an authenticator app and store the password safely.');
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === '--help' || command === 'help') {
    console.log(USAGE);
    return;
  }
  const { values } = parseArgs({
    args: rest,
    options: {
      email: { type: 'string' },
      name: { type: 'string' },
      role: { type: 'string' },
      reset: { type: 'boolean' },
      slug: { type: 'string' },
      'legal-name': { type: 'string' },
      'name-ar': { type: 'string' },
      'name-en': { type: 'string' },
      'branch-code': { type: 'string' },
      'branch-name-ar': { type: 'string' },
      'branch-name-en': { type: 'string' },
      city: { type: 'string' },
      merchant: { type: 'string' },
      partner: { type: 'string' },
      'fixed-amounts': { type: 'string' },
      min: { type: 'string' },
      max: { type: 'string' },
      'validity-days': { type: 'string' },
      'allow-custom': { type: 'boolean' },
      'commission-bps': { type: 'string' },
      'daily-limit': { type: 'string' },
      'total-limit': { type: 'string' },
      'shop-code': { type: 'string' },
      'shop-name-ar': { type: 'string' },
      'shop-name-en': { type: 'string' },
      address: { type: 'string' },
      hours: { type: 'string' },
    },
    strict: true,
  });

  const config = loadAppConfig();
  const handle = createDatabase(config.env.DATABASE_URL);
  const ctx = {
    db: handle.db,
    totpEncryptionKey: config.secrets.totpEncryptionKey,
    operator: process.env.PROVISION_OPERATOR ?? os.userInfo().username,
  };
  try {
    switch (command) {
      case 'admin':
        printCredentials(
          await provisionAdmin(ctx, {
            email: need(values, 'email'),
            name: need(values, 'name'),
            role: oneOf<AdminRole>(need(values, 'role'), ADMIN_ROLES, 'role'),
            reset: values.reset === true,
          }),
        );
        break;
      case 'merchant': {
        const result = await provisionMerchant(ctx, {
          slug: need(values, 'slug'),
          legalName: need(values, 'legal-name'),
          nameAr: need(values, 'name-ar'),
          nameEn: need(values, 'name-en'),
          branchCode: need(values, 'branch-code'),
          branchNameAr: need(values, 'branch-name-ar'),
          branchNameEn: need(values, 'branch-name-en'),
          city: need(values, 'city'),
          commissionBps: optionalInt(values['commission-bps']),
        });
        console.log(`Merchant ready: merchantId=${result.merchantId} branchId=${result.branchId}`);
        break;
      }
      case 'merchant-staff':
        printCredentials(
          await provisionMerchantStaff(ctx, {
            merchantSlug: need(values, 'merchant'),
            email: need(values, 'email'),
            name: need(values, 'name'),
            role: oneOf<MerchantRole>(need(values, 'role'), MERCHANT_ROLES, 'role'),
            branchCode: typeof values['branch-code'] === 'string' ? values['branch-code'] : undefined,
            reset: values.reset === true,
          }),
        );
        break;
      case 'product': {
        const result = await provisionProduct(ctx, {
          merchantSlug: need(values, 'merchant'),
          nameAr: need(values, 'name-ar'),
          nameEn: need(values, 'name-en'),
          fixedAmountsMinor: need(values, 'fixed-amounts')
            .split(',')
            .map((v) => {
              if (!/^\d+$/.test(v.trim())) throw new Error(`Invalid amount: ${v}`);
              return v.trim();
            }),
          allowCustomAmount: values['allow-custom'] === true,
          minAmountMinor: BigInt(need(values, 'min')),
          maxAmountMinor: BigInt(need(values, 'max')),
          validityDays: Number(values['validity-days'] ?? '365'),
        });
        console.log(`Product created: productId=${result.productId}`);
        break;
      }
      case 'partner': {
        const result = await provisionPartner(ctx, {
          slug: need(values, 'slug'),
          legalName: need(values, 'legal-name'),
          nameAr: need(values, 'name-ar'),
          nameEn: need(values, 'name-en'),
          dailyCashLimitMinor: BigInt(need(values, 'daily-limit')),
          totalCashLimitMinor: BigInt(need(values, 'total-limit')),
          shopCode: need(values, 'shop-code'),
          shopNameAr: need(values, 'shop-name-ar'),
          shopNameEn: need(values, 'shop-name-en'),
          city: need(values, 'city'),
          address: need(values, 'address'),
          openingHours: typeof values.hours === 'string' ? values.hours : '09:00-20:00',
          commissionBps: optionalInt(values['commission-bps']),
        });
        console.log(`Partner ready: partnerId=${result.partnerId} shopId=${result.shopId}`);
        break;
      }
      case 'partner-staff':
        printCredentials(
          await provisionPartnerStaff(ctx, {
            partnerSlug: need(values, 'partner'),
            email: need(values, 'email'),
            name: need(values, 'name'),
            role: oneOf<PartnerRole>(need(values, 'role'), PARTNER_ROLES, 'role'),
            shopCode: need(values, 'shop-code'),
            reset: values.reset === true,
          }),
        );
        break;
      default:
        console.error(`Unknown command: ${command}\n`);
        console.log(USAGE);
        process.exitCode = 2;
    }
  } finally {
    await handle.pool.end();
  }
}

main().catch((error) => {
  console.error('Provisioning failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
