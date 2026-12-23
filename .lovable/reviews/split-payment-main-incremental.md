# Incremental split-payment review

Base: GitHub main `865c7f1a5523fc9e92795558caab5c889517c697`.

Payment-source tests and baseline typecheck comparison used `32310abd8047daab8d3c65b4dba29683aa1a22d9`; later main commits were checked through the GitHub comparison API and do not modify the reviewed payment sources. All later main changes are preserved by using its latest tree.

## Already implemented in main

- Explicit customer-account and deferred allocations with separate totals.
- Blank initial amount; no automatic allocation to the first cash method.
- Searchable unified payment-method picker and customer-credit classification.
- Voucher footer actions and shared keyboard navigation.
- Per-installment currency and exchange-rate controls.
- Shared backend settlement for sales, purchases and milling; customer credit is separated from treasury tenders.
- Credit-limit validation after credit settlement, including ordinary deferred sales and invoice-edit reversal baselines.

## Added without replacing main's implementation

- Smart customer-credit/deferred fill converts the base-currency remainder into an existing row's own currency, preserving that currency.
- Fractional foreign cents cannot exceed the available customer credit or the unallocated remainder.
- A missing/invalid foreign exchange rate cannot silently be treated as 1:1 and confirmed.
- Confirmation derives base amount from current input rather than stale saved metadata.
- The customer-account method remains available when editing an invoice whose original ledger debit consumed the customer's credit. The shared settlement engine supplies the edit baseline; another customer's baseline is ignored.
- Focused regression tests cover these rules and the 100,000 total with cash 20,000, bank 20,000, held credit 50,000 and deferred 10,000.

## Verification and limits

- Current-main `verify:payments`: passed; payment unification checks 449 files.
- Split-tender and backend payment-settlement tests: passed.
- New allocation regression tests: passed.
- An isolated browser check exercised the shared allocation helper through the local editor with keyboard activation; it did not exercise the current-main currency picker or a real invoice save.
- Full current-main typecheck still fails. The unchanged baseline and modified snapshot produce identical diagnostics, including customer ledger, statement adapters and unavailable local dependencies. No additional diagnostic was introduced by this patch.
- No live database/save verification was possible with the current preview configuration. No schema, issued document number or numbering rule was changed.
- The old split-payment branch and treasury branch remain untouched. Only four payment source/test files and this report belong in the new GitHub branch.