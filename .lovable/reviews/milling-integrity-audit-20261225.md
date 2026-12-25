# Milling audit — 2026-12-25

Base: main b338de8a1793749eee4ca6b05472b246b48776ec. Main and previous payment/treasury branches are not modified.

## Confirmed defects fixed
- Document-based delivery checked duplicate item rows separately; it now aggregates them before validating and posting custody quantities.
- Mixed-sign custody adjustments applied one direction to both bags and kg; each dimension now keeps its own sign and only withdrawals are checked for sufficiency.
- Custody row locks did not serialize an empty ledger or guarantee a fresh snapshot after concurrent inserts. Separate transaction-level owner/warehouse locks now precede balance reads and repository writes.
- Fuel unit-cost snapshots were recalculated from currency-rounded journal amounts; they now retain the actual stock engine unit cost at creation and edit. Backdated fuel/labor entries and the operation timestamp use the document date.
- Zero-cost fuel/packaging reversals incorrectly requested the current inventory cost; zero is now preserved explicitly.
- Included packaging did not honor negative-production permission; it now uses that existing setting, as approved. Billed packaging continues to use the existing sales setting; fuel keeps its own setting.
- Packaging duplicate normalization silently rounded invalid quantity precision; precision is now validated before merging.
- Document processing could consume zero grain and still create outputs; the input contract now requires a positive grain quantity.
- Customer credit could change while a fully settled milling invoice left the customer cache stale; creation and reversal invalidate that cache after commit.
- Smart manufacturing used a separately rounded preview cost instead of the actual issued stock value and rounded all output shares independently. It now allocates the actual value, assigns residual cents to the last output, passes exact output values to inventory, posts negative-layer variances to 5112, and uses the source product inventory account.
- Smart manufacturing now rejects customer-owned grain/outputs and links its inventory movements and journal with the same generated source identifier.

## Verification completed
- 38 focused Node tests passed: milling integrity, packaging, smart manufacturing, expenses integrity and stock precision.
- StockEngine negative-balance/production-policy tests passed, including approved included-packaging permission enabled/disabled.
- PostgreSQL 18 scratch-database concurrency test passed with two transactions on both existing and initially empty custody balances. This is a synthetic schema, not the owner's database. The local server was stopped afterward.
- Existing communication engine: 51 tests passed. Existing per-event settings and reminder schedule: 55 tests passed, including hiding the grain-intake customer balance. No real SMS was sent and no communication settings changed.
- Existing payment-unification checks and payment rules passed.

## Unverified / remaining before handover
- No signed-in end-to-end intake→milling→delivery→edit→reverse run against the owner's database, no reconciliation of real balances or chart-of-account settings, and no live SMS/reminder delivery.
- Full frontend typecheck is blocked by errors already present in the unmodified main baseline (currency-flag dependency, customer ledger, purchase-payment hook, image-export dependency/types). Backend tsgo cannot consume its legacy baseUrl configuration; a full backend build is not certified.
- Full regression of returns, grain stock conversion, production edits/reversals, multi-currency milling tenders and all expense categories remains necessary. Existing paths were read but are not certified by this audit.
- No historical rows were repaired, no production migration applied, no global document-numbering changes made, and no live business settings changed.
- Credits ran out before full-system acceptance could finish. This branch contains tested incremental fixes, not a guarantee of a defect-free production system; continue the remaining acceptance work when credits are available.
