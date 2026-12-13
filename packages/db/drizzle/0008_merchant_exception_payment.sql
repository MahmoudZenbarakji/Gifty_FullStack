-- Merchant exception card issuance (compensation / in-store gift) records a paid order
-- with payment_method = merchant_exception. Real customer purchase rails are unchanged.
ALTER TYPE "payment_method" ADD VALUE IF NOT EXISTS 'merchant_exception';
