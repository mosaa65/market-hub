-- Payments created before allocation tracking was introduced may already have
-- funded invoices without a persisted allocation row. Do not treat their full
-- amounts as unused customer credit. Keep every payment and existing explicit
-- allocation untouched; new receipts are marked trackable by the application.
UPDATE public.customer_payments
   SET allocation_tracking = false
 WHERE allocation_tracking = true
   AND transaction_type <> 'refund';

COMMENT ON COLUMN public.customer_payments.allocation_tracking IS
  'True only for receipts created while invoice allocation is recorded atomically; legacy receipts without complete allocation history are excluded from future credit attribution.';
