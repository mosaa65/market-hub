# HRM System Implementation Plan — Vortex ERP

> **Document type:** Architecture & Implementation Plan (analysis only — no code, no migrations)
> **Status:** Proposed · **Date:** 2026-12-07
> **Owner:** ERP Solution Architecture
> **Scope:** Design of a native Human Resources module (HRM) for Vortex ERP, fully integrated with the existing accounting engine and design system.

---

## Table of Contents

1. [Executive Summary](#1-executive-summary)
2. [Current Project Analysis](#2-current-project-analysis)
3. [HR Module Scope](#3-hr-module-scope)
4. [Business Requirements](#4-business-requirements)
5. [Functional Requirements](#5-functional-requirements)
6. [Database Design Plan](#6-database-design-plan)
7. [Navigation Structure](#7-navigation-structure)
8. [Complete Page List](#8-complete-page-list)
9. [UI/UX Guidelines](#9-uiux-guidelines)
10. [Module Relationships](#10-module-relationships)
11. [Payroll Accounting Integration](#11-payroll-accounting-integration)
12. [Chart of Accounts Review](#12-chart-of-accounts-review)
13. [Roles & Permissions](#13-roles--permissions)
14. [Reports](#14-reports)
15. [Implementation Phases](#15-implementation-phases)
16. [Risks & Edge Cases](#16-risks--edge-cases)
17. [Recommended Development Order](#17-recommended-development-order)

---

## 1. Executive Summary

Vortex ERP today is a **commerce-first ERP** with a mature transactional core (POS, sales, purchasing, inventory, treasury, expenses, production, milling) and a **real double-entry accounting engine** (`accounts`, `journal_entries`, `journal_lines`, `fiscal_periods`) that is written to exclusively through the backend `AccountingService` — never by ad-hoc SQL. Business logic has been deliberately moved out of PostgreSQL into the NestJS/Fastify backend, and migrations are restricted to schema, constraints, indexes, RLS and integrity triggers.

The HRM module must therefore be built **as a first-class domain inside that architecture**, not as a parallel mini-app:

- **One accounting model.** Every payroll event becomes a balanced journal entry created through `AccountingService.createJournalEntryInner`, carrying a `source_type` / `source_id` that points back to the HR document. No HR-specific ledger, no shadow balances.
- **One identity model.** Employees are HR master data; users are authentication identities. They are linked, never merged. Payroll is *not* a permission system.
- **One design system.** All HR screens are composed from `ListPage`, `RecordsView`, `DataTable`, `Modal`, `FormGrid`/`FormSection`, `StatusBadge`, `AmountInput`, `Pagination` and the existing tokens. No bespoke tables, dialogs or colour palettes.
- **One navigation registry.** HR pages are registered once in `ROUTE_REGISTRY` and guarded once in `ROUTE_ACCESS`; the sidebar, omnisearch and command palette derive from the same source.

**Headline architectural finding.** Payroll is the only ERP workflow that simultaneously touches *employees* (master data), *attendance* (daily operations), *statutory obligations* (liabilities), *treasury* (payments) and *accounting* (accrual + settlement). In the ADR-007 dependency ladder, HR therefore sits **above treasury (L10)** — a new **L13 HR domain** that may call `accounting` and `treasury`, and may be called by nothing but transport/reporting. Placing it lower would create an upward dependency and violate the architecture.

**Headline gap.** `journal_lines` currently has **no cost-centre or project dimension**. Cost centres exist only inside the expenses module (`expense_cost_centers`). Because payroll must be allocatable by department / branch / cost centre for management reporting, Phase 6 must add **nullable `cost_center_id` (and `project_id`) to `journal_lines`** as a *schema-only* migration — no business logic, consistent with ADR-008.

**Delivery shape.** Seven incremental phases (org data → contracts → time & attendance → leave → payroll engine → payroll accounting → payments/loans/reports), each independently shippable and each closing with the project's existing quality gates (`npm run lint`, backend build, unit + transaction tests).

---

## 2. Current Project Analysis

### 2.1 Technology stack (verified)

| Layer | Technology | Evidence |
| :--- | :--- | :--- |
| Frontend | React 19, TanStack Start / Router (file-based routes) | `package.json`, `src/routes/*` |
| UI | Tailwind CSS v4, shadcn/ui (New York), Radix primitives, Lucide, Recharts, Sonner | `src/components/ui/*`, `src/components/vortex-ui/*` |
| State / data | TanStack React Query, Zod validation | `src/hooks/*`, `backend/**/dto/*` |
| Backend | **Standalone NestJS + Fastify** (`backend/`), hexagonal modules, `nestjs-zod`, Swagger | `backend/src/app.module.ts`, `docs/architecture/NESTJS_MIGRATION_MASTER_PLAN.md` |
| Data access | `pg` Pool + Kysely typing, `withTransaction` Unit of Work, `withSavepoint` | `backend/src/core/database/*`, ADR-003/004 |
| Database | PostgreSQL (Supabase) — schema, constraints, indexes, RLS, integrity triggers only | `supabase/migrations/*`, ADR-002/008 |
| Auth | Supabase Auth (JWT) → `SupabaseAuthGuard` → `ServerSession` | `backend/src/core/auth/*` |
| i18n | Custom provider, AR/EN dictionaries, runtime RTL/LTR | `src/lib/i18n.tsx` |
| Printing | Unified document data + template registry + PDF | `src/lib/templates/*`, `src/lib/printing/*` |

### 2.2 Backend modules already implemented

`identity`, `catalog`, `accounting`, `stock`, `inventory`, `sales`, `treasury`, `purchasing`, `expenses`, `production`, `milling`, `reports` (see `backend/src/app.module.ts`). Each module follows the same internal shape:

```
backend/src/modules/<domain>/
├── <domain>.module.ts
├── controllers/        # thin transport: guard + zod DTO + service call
├── services/           # use cases, transaction boundary (withTransaction)
├── domain/             # pure rules (no framework, no SQL)
├── infrastructure/     # repositories — the only place SQL lives
└── dto/                # nestjs-zod schemas + inferred classes
```

Frontend reaches the backend through `src/lib/api/nest-client.ts` (bearer JWT injection, typed `ApiResponse<T>`, `ApiError` with code/message/details). The HR module must extend **this** client, not `supabase.rpc`.

### 2.3 Accounting engine (verified contracts)

| Object | Key columns | Notes |
| :--- | :--- | :--- |
| `accounts` | `code varchar(20)`, `name_ar`, `account_type` (`ASSET`/`LIABILITY`/`EQUITY`/`REVENUE`/`EXPENSE`), `parent_id`, `is_system`, `is_postable`, `is_active`, `requires_reconciliation`, `costing_scope` | Account **codes are contracts** consumed by posting logic. |
| `journal_entries` | `entry_number`, `entry_date`, `memo`, `status` (`DRAFT`/`POSTED`/`REVERSED`), `source_type`, `source_id`, `is_system`, `reverses_id`, `total_debit`, `total_credit` | `journal_posted_has_totals` requires balanced, non-zero posted entries. |
| `journal_lines` | `entry_id`, `account_id`, `debit`, `credit`, `memo`, `partner_type`, `partner_id` | One-sided check enforced; **no cost centre column today**. |
| `fiscal_periods` | `fiscal_year`, `period_no`, `start_date`, `end_date`, `status` (`OPEN`/`CLOSED`) | `assertPeriodOpen` blocks posting into a closed period; dates outside any defined period are allowed. |

Posting contract in code: `AccountingService.createJournalEntry(session, dto)` → `createJournalEntryInner(tx, session, dto)` — validates memo, ≥2 lines, no dual-sided line, non-negative amounts, **balance**, period open, resolves account codes, assigns `JE-YYYYMMDD` number, writes audit. Manual entries restricted to `owner|manager|accountant`; system entries pass `isSystem: true`. Reversal via `reverseJournalEntryInner` (reason required, POSTED only).

### 2.4 Identity, roles and access

- `app_role` enum = `owner | manager | accountant | cashier | warehouse`. There is **no HR role** today.
- Route authorisation is centralised: `ROUTE_REGISTRY` (metadata, roles, moduleId) → `ROUTE_ACCESS` (fallback rules) → `canAccessRoute()`; sidebar, omnisearch and command palette all derive from it. Unknown paths **fail closed**.
- Module gating: `SYSTEM_MODULES` in `src/lib/modules.tsx` (ids: `core`, `pos`, `purchases`, `expenses`, `analytics`, `multi_warehouse`, `batches`, `milling_operations`, `advanced_accounting`, …) with `dependencies`, `navItems`, `routes`; plans (`starter`/`professional`/`enterprise`) select modules.
- Backend authorisation is capability-based (`authorize(session, capability, resource)`, ADR-005) with RLS as defence-in-depth.

### 2.5 Existing "employee" touch-points (must be reconciled, not duplicated)

| Touch-point | Current state | HR implication |
| :--- | :--- | :--- |
| `expense_entries.employee_id uuid` | Nullable, **no FK** (HR did not exist) | Add FK to `hr_employees(id)` once created; keep nullable for legacy rows. |
| `expense_entries.payee_type` enum | Includes `EMPLOYEE`; `expense_entry_type` includes `EMPLOYEE`, `ADVANCE` | Employee reimbursements and advances already route through expenses. Payroll **must not** duplicate them. |
| `expense_ledger_account_mappings` | `EMPLOYEE_PAYABLE` → account `2221` (accrued expenses) | Payroll payable should use a dedicated sub-account (see §12), not the shared `2221`. |
| `expense_cost_centers`, `expense_projects` | Standalone tables used by expense lines | **Reuse as the HR cost-centre / project dimension.** Do not create `hr_cost_centers`. |
| `warehouses` | `name`, `code`, `address`, `is_default`, `is_active` — the de-facto **branch** table | Employees reference a branch through `warehouse_id`. |
| `company_settings` (singleton `id=1`) | Company profile, currency, numbering, JSON feature blocks | HR settings live here as an `hr` JSON block, consistent with `catalog_modules`. |
| Docs | `development/guides/architecture/2026-09-30_guide_expenses-module.md` §7 explicitly states: *"تعويضات الموظفين … لا يوجد ربط بالأجور لأن بنية HR غير موجودة"* | This plan closes that documented gap. |

### 2.6 Document numbering & i18n

`src/lib/document-numbering.ts` defines sections `sales | purchase | inventory | production | milling | receipts | payments | finance | general`. HR needs its own prefix family (`PAY`, `ADV`, `LOAN`, `LV`, `OT`) — either a new `hr` section or a documented mapping onto `finance`; see §7.4. i18n keys are flat dotted (`nav.*`, `common.*`, `expenses.*`); HR adds an `hr.*` namespace plus `nav.section.hr`.

---

## 3. HR Module Scope

### 3.1 In scope

| Capability area | Included | Notes |
| :--- | :--- | :--- |
| Organisation structure | Departments (tree), positions/job titles, branches (via warehouses), cost-centre mapping | Departments map 1:1 (optionally) to `expense_cost_centers` for reporting parity. |
| Employee master data | Personal data, national ID, contacts, bank details, hire/termination dates, employment status | Sensitive columns protected (see §13.4). |
| Employment contracts | Contract types, start/end, probation, notice, salary basis, amendments | Amendments are versioned documents, not silent edits. |
| Compensation structure | Salary components (earning / deduction / employer contribution), employee assignments, effective dating | Component types are data, not code — statutory rates change. |
| Time & attendance | Shifts, rosters, daily attendance, punches/manual entry, overtime, lateness, absence | Manual entry first; device/API integration later. |
| Leave management | Leave types, entitlements, accrual, balances, requests, approval workflow | Leave feeds payroll (unpaid leave, encashment). |
| Holidays | Company/public holiday calendar, per branch | Drives working-day maths for proration and overtime. |
| Payroll | Periods, runs, calculation, review, approval, posting, payment, reversal | The financial heart of the module. |
| Payroll accounting | Accrual, statutory liabilities, settlement, advances/loans, EOS | Through `AccountingService` only. |
| Loans & advances | Employee loans, instalments, mid-cycle advances, payroll recovery | Receivable asset, not expense. |
| Termination | Resignation, dismissal, contract end, clearance, final settlement, EOS benefit | Generates a final payroll run and liability settlement. |
| Employee documents | Contracts, IDs, certificates, expiry alerts | Storage bucket + metadata table. |
| Employee assets | Assignment/return of company assets, custody acknowledgement | Links to `fixed_assets` when the asset is capitalised. |
| Performance (light) | Review cycles, ratings, goals (optional module flag) | Deliberately minimal; not a full talent suite. |
| Reports & dashboards | Payroll, attendance, headcount, cost, statutory, reconciliation | Uses the existing report engine contracts. |
| Permissions | Capability matrix, route guards, salary confidentiality | Extends existing role model; see §13. |

### 3.2 Explicitly out of scope (for this plan)

- Recruitment / ATS, onboarding portals, training LMS, competency frameworks.
- Full performance/talent suite (9-box, succession, compensation benchmarking).
- Biometric hardware drivers (only an ingestion contract is designed).
- Multi-country statutory engines — the model supports one jurisdiction per company, with rates as data.
- Employee self-service mobile app (designed as a later extension, not in the first release).

### 3.3 Design principles

1. **Employees ≠ users.** An employee may exist without a login (warehouse labour, drivers). A user may exist without an employee record (external accountant). Linking is optional and explicit.
2. **Documents, not rows.** Attendance, leave, payroll and termination follow the project's document pattern: header + lines + status machine + audit trail, edited only through use cases.
3. **Effective dating.** Contracts, salary structures and component rates carry `effective_from` / `effective_to`; history is never overwritten.
4. **Money is `numeric(18,2)`; rates are `numeric(9,4)`.** No floats anywhere in payroll.
5. **Idempotency.** Every posting/payment call accepts an `idempotencyKey`; a retried request must not double-post.
6. **Immutability after posting.** A posted payroll run is reversed, never edited — mirroring expenses and journal entries.

---

## 4. Business Requirements

| ID | Requirement | Rationale | Priority |
| :--- | :--- | :--- | :--- |
| BR-01 | Maintain a single employee registry shared by payroll, expenses and asset custody. | Today employee identity is a free-text/UUID with no FK; duplicate records break cost reporting. | P0 |
| BR-02 | Payroll must produce balanced journal entries automatically on posting. | Manual payroll journals are the largest source of month-end error in trading ERPs. | P0 |
| BR-03 | Statutory liabilities (social insurance employee + employer, income tax) must be tracked as liabilities until paid. | Legal compliance and cash-flow visibility. | P0 |
| BR-04 | Salaries must be allocatable to department / branch / cost centre. | Management reporting and production/milling cost absorption (accounts `5251`, `5351`). | P0 |
| BR-05 | Advances and loans must reduce net pay automatically and clear the receivable. | Prevents off-book lending and phantom expenses. | P0 |
| BR-06 | Payroll must never be recorded twice — once as a payroll run and again as an expense. | Double-counting salaries is a common ERP failure. | P0 |
| BR-07 | Attendance, leave and overtime must be auditable per day, per employee. | Disputes and statutory inspections. | P1 |
| BR-08 | Salary data must be visible only to authorised roles, enforced server-side. | Confidentiality; RLS alone cannot express column-level secrecy for a shared table. | P0 |
| BR-09 | Payroll periods must respect the fiscal-period lock. | Posting into a closed period is already forbidden by `assertPeriodOpen`. | P0 |
| BR-10 | Payslips and payroll registers must print in Arabic and English, RTL-aware. | Existing printing engine and bilingual UI commitment. | P1 |
| BR-11 | Termination must compute final settlement including leave encashment and EOS benefit. | Legal exposure on exit. | P1 |
| BR-12 | Every payroll action must be attributable in `audit_logs`. | Governance parity with sales/expenses. | P0 |

### 4.1 Business rules (normative)

| Rule | Statement |
| :--- | :--- |
| BR-R1 | A payroll run may be posted only if its period is `OPEN` and its status is `APPROVED`. |
| BR-R2 | A posted run cannot be edited; only reversed (full reversal, with reason), then re-run. |
| BR-R3 | Net pay = Σ earnings − Σ employee deductions. It can never be negative; a negative result is a blocking validation error. |
| BR-R4 | Employer contributions are expenses and liabilities, never deductions from the employee. |
| BR-R5 | Loan/advance recovery in a run may not exceed the outstanding balance. |
| BR-R6 | One active contract per employee at any point in time (overlap rejected by constraint/validation). |
| BR-R7 | A terminated employee cannot appear in a run whose period starts after the termination date, except for the final settlement run. |
| BR-R8 | Attendance for a locked payroll period becomes read-only. |
| BR-R9 | Payroll posting creates exactly one journal entry per run (accrual), plus one per payment event. Re-posting is impossible (`source_type`+`source_id` uniqueness). |
| BR-R10 | Currency follows `company_settings`; the run stores a currency snapshot for historical accuracy. |

---

## 5. Functional Requirements

### 5.1 Organisation

- **FR-ORG-1** Create/edit departments with parent hierarchy (cycle-safe), manager, and optional cost-centre link.
- **FR-ORG-2** Create/edit positions with department, grade, and default salary band (informational).
- **FR-ORG-3** Assign employees to a branch (warehouse) and department; branch list is read from `warehouses`.

### 5.2 Employees & contracts

- **FR-EMP-1** Employee file: code (auto-numbered `EMP-0001`), names (AR/EN), national ID, birth date, gender, marital status, phone, email, address, emergency contact, bank name/IBAN/account, hire date, status (`DRAFT`, `ACTIVE`, `ON_LEAVE`, `SUSPENDED`, `TERMINATED`).
- **FR-EMP-2** Optional link to an auth user (`user_id`), one-to-one, unique when present.
- **FR-EMP-3** Document attachments with type, number, issue/expiry dates and expiry alerts.
- **FR-EMP-4** Contracts: type (`PERMANENT`, `FIXED_TERM`, `PART_TIME`, `CONTRACTOR`), start/end, probation, notice period, pay frequency, basic salary, currency, working hours.
- **FR-EMP-5** Contract amendments create a new version with `effective_from`; the previous version is closed, never deleted.
- **FR-EMP-6** Salary structure: assign components with amounts/rates and effective dates; total gross is computed, never typed.

### 5.3 Time, attendance, shifts, holidays

- **FR-TIME-1** Define shifts (start, end, break, grace minutes, weekend pattern, cross-midnight flag).
- **FR-TIME-2** Assign rosters per employee per date range; default shift fallback.
- **FR-TIME-3** Record daily attendance: present, absent, late (minutes), early leave, half-day, holiday-worked, remote.
- **FR-TIME-4** Manual entry with reason + approver; bulk import contract for devices (later).
- **FR-TIME-5** Overtime requests with multiplier and approval; approved OT becomes a payroll earning component.
- **FR-TIME-6** Holiday calendar per branch; used by proration and OT classification.

### 5.4 Leave

- **FR-LEV-1** Leave types (annual, sick, unpaid, maternity, emergency) with paid/unpaid flag and accrual rule (monthly/annual, carry-forward cap).
- **FR-LEV-2** Entitlement and balance per employee per year, with ledger of accruals/consumptions/adjustments.
- **FR-LEV-3** Request workflow: `DRAFT → SUBMITTED → APPROVED | REJECTED → CANCELLED`.
- **FR-LEV-4** Approval validates balance, overlap, minimum staffing (optional) and blackout dates.
- **FR-LEV-5** Unpaid leave days reduce payable days in the run; encashment is a one-off earning.

### 5.5 Payroll

- **FR-PAY-1** Payroll period (monthly default) with start/end, pay date, and status independent of `fiscal_periods` (but posting checks the fiscal lock).
- **FR-PAY-2** Payroll run: `DRAFT → CALCULATED → REVIEWED → APPROVED → POSTED → PAID → CLOSED` (+ `CANCELLED`, `REVERSED`).
- **FR-PAY-3** Calculation engine: proration by payable days, fixed + percentage components, OT, allowances, deductions, statutory contributions, loan instalments, arrears.
- **FR-PAY-4** Line-level drill-down: every amount traceable to component, attendance or adjustment.
- **FR-PAY-5** Manual adjustments (bonus, penalty, correction) require reason and approval; they are lines, not edits to computed values.
- **FR-PAY-6** Review screen shows exceptions: negative net, missing bank details, missing contract, zero attendance, loan over-recovery.
- **FR-PAY-7** Posting generates the accrual journal entry and freezes the run.
- **FR-PAY-8** Payment generates settlement entries per payment method (cash/bank/wallet/cheque) via treasury.
- **FR-PAY-9** Payslip generation per employee, printable and PDF, bilingual.

### 5.6 Loans, advances, termination

- **FR-LOAN-1** Loan: principal, instalments, start period, interest (optional, default 0), status.
- **FR-LOAN-2** Disbursement posts Dr employee receivable / Cr cash-bank.
- **FR-LOAN-3** Each payroll run recovers the scheduled instalment and credits the receivable.
- **FR-LOAN-4** Early settlement and restructuring supported with audit.
- **FR-TERM-1** Termination document: type, last working day, reason, clearance checklist.
- **FR-TERM-2** Final settlement run: unpaid salary, leave encashment, EOS benefit, loan clearance, asset return.
- **FR-TERM-3** Termination blocks future payroll and disables the linked user (optional, audited).

### 5.7 Assets & performance

- **FR-AST-1** Assign company assets (from `fixed_assets` or free-text for low-value items) to an employee with issue/return dates and condition.
- **FR-AST-2** Custody acknowledgement printable; outstanding assets block clearance.
- **FR-PRF-1** (Optional flag) Review cycles with period, reviewer, rating, comments; read-only after close.

### 5.8 Reporting & settings

- **FR-REP-1** Payroll register, payslips, bank transfer file, department/cost-centre summary, statutory reports, loan aging, attendance and leave reports, headcount and turnover.
- **FR-SET-1** HR settings block in `company_settings.hr`: working days, weekend pattern, OT multipliers, proration basis (`CALENDAR_DAYS` | `WORKING_DAYS`), payroll approver, payslip template, module toggles (performance, self-service).

---

## 6. Database Design Plan

> **Rules inherited from the project (non-negotiable):**
> migrations contain **only** tables, FKs, indexes, constraints, enums, RLS and integrity triggers — **no business logic** (ADR-002/008). All workflow rules live in `backend/src/modules/hr/**`. Every table is `public.*`, uses `uuid DEFAULT gen_random_uuid()`, `numeric(18,2)` for money, `numeric(9,4)` for rates, `timestamptz DEFAULT now()` for audit columns, and `snake_case` naming. All new tables enable RLS with the existing `has_role` / `is_staff` helpers.

### 6.1 Table inventory (proposed)

| # | Table | Purpose | Key relations |
| :--- | :--- | :--- | :--- |
| 1 | `hr_settings` | Per-company HR configuration (or JSON block in `company_settings`) | — |
| 2 | `hr_departments` | Department tree | `parent_id → hr_departments`, `cost_center_id → expense_cost_centers` (nullable) |
| 3 | `hr_positions` | Job titles / grades | `department_id → hr_departments`, `reports_to_position_id` |
| 4 | `hr_employees` | Master record | `department_id`, `position_id`, `branch_id → warehouses.id`, `user_id → auth.users` (nullable, unique) |
| 5 | `hr_employee_contracts` | Contract versions | `employee_id`, unique active window per employee |
| 6 | `hr_salary_components` | Component catalogue | `type` enum (`EARNING`/`DEDUCTION`/`EMPLOYER_CONTRIBUTION`) |
| 7 | `hr_employee_components` | Employee ↔ component assignment (effective-dated) | `employee_id`, `component_id` |
| 8 | `hr_shift_templates` | Shift definition | — |
| 9 | `hr_shift_assignments` | Employee roster | `employee_id`, `shift_id`, date range |
| 10 | `hr_attendance_days` | One row per employee per date | `employee_id`, `shift_id`, `status` |
| 11 | `hr_overtime_requests` | OT requests & approvals | `employee_id`, `attendance_day_id` |
| 12 | `hr_holidays` | Holiday calendar | `branch_id` nullable (company-wide when null) |
| 13 | `hr_leave_types` | Leave catalogue & accrual rules | — |
| 14 | `hr_leave_balances` | Per employee, per type, per year | `employee_id`, `leave_type_id`, `year` |
| 15 | `hr_leave_requests` | Leave documents | `employee_id`, `leave_type_id` |
| 16 | `hr_payroll_periods` | Payroll calendar | month/year, pay date, status |
| 17 | `hr_payroll_runs` | Payroll document header | `period_id`, `status`, totals, `journal_entry_id` |
| 18 | `hr_payroll_lines` | One row per employee in a run | `run_id`, `employee_id`, `contract_id`, totals |
| 19 | `hr_payroll_line_components` | Component breakdown per line | `line_id`, `component_id`, `amount`, `source` |
| 20 | `hr_payroll_adjustments` | Manual bonus/penalty/correction | `run_id`, `employee_id`, `component_id`, reason |
| 21 | `hr_payroll_payments` | Settlement per run/employee/method | `run_id`, `journal_entry_id`, `treasury voucher ref` |
| 22 | `hr_loans` | Employee loans | `employee_id`, `principal`, `outstanding` |
| 23 | `hr_loan_installments` | Schedule & recovery | `loan_id`, `payroll_line_id` (nullable until recovered) |
| 24 | `hr_employee_documents` | Document metadata | `employee_id`, `document_type` |
| 25 | `hr_employee_assets` | Asset custody | `employee_id`, `fixed_asset_id` (nullable) |
| 26 | `hr_terminations` | Termination / final settlement | `employee_id`, `run_id` (final) |
| 27 | `hr_performance_reviews` | Optional reviews | `employee_id`, `cycle_id` |

### 6.2 Core column detail

**`hr_employees`**

```text
id uuid PK
employee_code varchar(20) UNIQUE          -- EMP-0001, generated by backend numbering
full_name_ar text NOT NULL
full_name_en text
national_id varchar(40) UNIQUE
birth_date date, gender text, marital_status text
phone text, email text, address text, emergency_contact text
branch_id uuid → warehouses(id)           -- the project's branch concept
department_id uuid → hr_departments(id)
position_id uuid → hr_positions(id)
user_id uuid → auth.users(id) UNIQUE NULL -- optional login link
hire_date date NOT NULL
termination_date date NULL
status text CHECK IN ('DRAFT','ACTIVE','ON_LEAVE','SUSPENDED','TERMINATED')
bank_name text, bank_account text, iban text
salary_secret boolean DEFAULT false        -- extra confidentiality flag (see §13.4)
created_at, updated_at timestamptz
```

**`hr_payroll_runs`**

```text
id uuid PK
run_number text UNIQUE                    -- PAY-YYYYMM-0001
period_id uuid → hr_payroll_periods(id)
status text CHECK IN ('DRAFT','CALCULATED','REVIEWED','APPROVED','POSTED','PAID','CLOSED','CANCELLED','REVERSED')
currency text NOT NULL, currency_symbol text NOT NULL
employee_count integer, total_earnings numeric(18,2), total_deductions numeric(18,2),
total_employer_contributions numeric(18,2), total_net numeric(18,2)
journal_entry_id uuid → journal_entries(id) NULL
reverses_run_id uuid NULL, reversed_by_entry_id uuid NULL
calculated_at, approved_by, approved_at, posted_by, posted_at, paid_at, closed_at
version integer DEFAULT 1                 -- optimistic locking, same pattern as expenses
```

**`hr_payroll_lines`**

```text
id uuid PK
run_id uuid → hr_payroll_runs(id) ON DELETE CASCADE
employee_id uuid → hr_employees(id)
contract_id uuid → hr_employee_contracts(id)
department_id uuid, branch_id uuid, cost_center_id uuid   -- snapshot for allocation
payable_days numeric(6,2), absent_days numeric(6,2), unpaid_leave_days numeric(6,2)
basic numeric(18,2), earnings numeric(18,2), deductions numeric(18,2),
employer_contributions numeric(18,2), net_pay numeric(18,2) CHECK (net_pay >= 0)
loans_recovered numeric(18,2), tax_amount numeric(18,2), social_employee numeric(18,2)
UNIQUE (run_id, employee_id)
```

**`hr_payroll_line_components`**

```text
id uuid PK
line_id uuid → hr_payroll_lines(id) ON DELETE CASCADE
component_id uuid → hr_salary_components(id)
component_code text, component_type text                 -- snapshot (never trust joins for history)
quantity numeric(12,4), rate numeric(18,4), amount numeric(18,2)
source text CHECK IN ('CONTRACT','ATTENDANCE','OVERTIME','LEAVE','ADJUSTMENT','LOAN','STATUTORY','ARREARS','TERMINATION')
source_ref uuid NULL
```

**`hr_loans`** — `principal`, `outstanding`, `installment_amount`, `installments_count`, `start_period_id`, `status` (`DRAFT`,`ACTIVE`,`SETTLED`,`WRITTEN_OFF`,`CANCELLED`), `disbursement_entry_id`.

**`hr_attendance_days`** — `employee_id`, `work_date`, `shift_id`, `check_in`, `check_out`, `worked_minutes`, `late_minutes`, `early_minutes`, `overtime_minutes`, `status` (`PRESENT`,`ABSENT`,`LATE`,`HALF_DAY`,`LEAVE`,`HOLIDAY`,`REMOTE`,`REST_DAY`), `source` (`MANUAL`,`IMPORT`,`DEVICE`,`SYSTEM`), `UNIQUE (employee_id, work_date)`.

### 6.3 Enums (new `public.*` types)

`hr_employment_status`, `hr_contract_type`, `hr_contract_status`, `hr_attendance_status`, `hr_attendance_source`, `hr_leave_status`, `hr_component_type`, `hr_component_calc` (`FIXED`,`PERCENT_OF_BASIC`,`PERCENT_OF_GROSS`,`PER_DAY`,`PER_HOUR`,`FORMULA_REF`), `hr_payroll_run_status`, `hr_payroll_period_status`, `hr_loan_status`, `hr_termination_type`, `hr_document_type`, `hr_asset_status`.

### 6.4 Constraints & indexes (illustrative, not code)

| Concern | Design |
| :--- | :--- |
| One active contract | Partial unique index `(employee_id) WHERE status = 'ACTIVE'`; plus overlap check in Use Case. |
| Double posting | Partial unique index on `journal_entries (source_type, source_id) WHERE source_id IS NOT NULL AND source_type LIKE 'hr_%'`. |
| Double payment | `UNIQUE (run_id, employee_id, payment_method)` in `hr_payroll_payments`, plus `idempotency_key UNIQUE`. |
| Payroll edit lock | Trigger/constraint: after `POSTED`, financial columns immutable (same pattern as `expense_entries`). |
| Fast queries | `hr_attendance_days (employee_id, work_date)`, `hr_payroll_lines (run_id)`, `hr_leave_requests (employee_id, status)`, `hr_employees (status, department_id)`, `hr_loans (employee_id, status)`. |
| Money integrity | `CHECK (amount >= 0)` on gross components; net `>= 0`; `credit/debit` one-sided enforced by existing journal constraint. |
| Tenant safety | No `tenant_id` (project is single-company per deployment; multi-tenant lives in `platform_*`). RLS mirrors `is_staff` / role helpers. |

### 6.5 Required schema-only additions to existing tables

| Table | Change | Why | Phase |
| :--- | :--- | :--- | :--- |
| `journal_lines` | Add nullable `cost_center_id uuid → expense_cost_centers(id)`, `project_id uuid → expense_projects(id)`, index on `(cost_center_id, account_id)`. | Payroll and expense allocation must be reportable from the GL. Existing rows untouched; existing posting paths ignore the columns. | 6 |
| `expense_entries` | Add FK `employee_id → hr_employees(id)` (nullable, `ON DELETE SET NULL`). | Turn the existing free UUID into a real reference once employees exist. | 2 |
| `company_settings` | Nothing structural — `hr` JSON block accepted. | Consistent with `catalog_modules`. | 2 |
| `journal_entries` | Partial unique index for `hr_*` source types. | Makes double-posting impossible at the database level. | 6 |

### 6.6 Entity relationships

```mermaid
erDiagram
    hr_departments ||--o{ hr_positions : has
    hr_departments ||--o{ hr_employees : groups
    hr_positions ||--o{ hr_employees : titles
    warehouses ||--o{ hr_employees : branch
    auth_users ||--o| hr_employees : login
    hr_employees ||--o{ hr_employee_contracts : signs
    hr_employees ||--o{ hr_employee_components : earns
    hr_salary_components ||--o{ hr_employee_components : defines
    hr_employees ||--o{ hr_attendance_days : attends
    hr_shift_templates ||--o{ hr_attendance_days : schedules
    hr_employees ||--o{ hr_leave_requests : requests
    hr_leave_types ||--o{ hr_leave_requests : typed
    hr_payroll_periods ||--o{ hr_payroll_runs : opens
    hr_payroll_runs ||--o{ hr_payroll_lines : contains
    hr_payroll_lines ||--o{ hr_payroll_line_components : breaks_down
    hr_payroll_runs ||--o{ hr_payroll_payments : settles
    hr_employees ||--o{ hr_loans : borrows
    hr_loans ||--o{ hr_loan_installments : schedules
    hr_payroll_runs ||--o| journal_entries : posts
    hr_employees ||--o{ hr_employee_assets : custodies
    hr_employees ||--o{ hr_terminations : exits
```

---

## 7. Navigation Structure

### 7.1 Where HR sits

A new top-level sidebar section **"الموارد البشرية / Human Resources"** is added to `RouteCategory` and to `SIDEBAR_SECTION_ORDER`, placed **after `opening_balances` and before `admin`** — HR is an operational domain, not an administrative appendix, and it must be reachable without opening Settings.

```text
… → finance → treasury → opening_balances → HR → admin → settings
```

HR pages are **not** hidden behind Settings; only HR *configuration* (`/hr/settings`) lives in the HR section, while company-level defaults (weekend, currency) remain in `/settings`.

### 7.2 Sidebar entries (top level of the section)

| Order | Entry | Path | Icon (Lucide) | Primary roles |
| :--- | :--- | :--- | :--- | :--- |
| 1 | لوحة الموارد البشرية | `/hr` | `LayoutDashboard` | owner, manager |
| 2 | الموظفون | `/hr/employees` | `Users` | owner, manager |
| 3 | الحضور والانصراف | `/hr/attendance` | `Clock` | owner, manager, warehouse |
| 4 | الإجازات | `/hr/leaves` | `CalendarDays` | owner, manager |
| 5 | الرواتب | `/hr/payroll` | `Wallet` | owner, manager, accountant |
| 6 | السلف والقروض | `/hr/loans` | `HandCoins` | owner, manager, accountant |
| 7 | عقود ومستندات | `/hr/documents` | `FileText` | owner, manager |
| 8 | العُهد والأصول | `/hr/assets` | `PackageCheck` | owner, manager, warehouse |
| 9 | التقارير | `/hr/reports` | `BarChart3` | owner, manager, accountant |
| 10 | إعدادات الموارد البشرية | `/hr/settings` | `Settings2` | owner |

Sub-pages (`/hr/employees/$id`, `/hr/payroll/runs/$runId`, `/hr/leaves/types`, …) use `sidebarParentId` so they remain searchable and directly openable but do not clutter the sidebar — exactly the pattern used by report sub-entries.

### 7.3 Module registration

Add a `hr` entry to `SYSTEM_MODULES` in `src/lib/modules.tsx`:

```text
id: "hr"  ·  category: "module"  ·  dependencies: ["core", "expenses", "advanced_accounting"]
navItems: ["/hr", "/hr/employees", "/hr/attendance", "/hr/leaves", "/hr/payroll", "/hr/loans", …]
routes:   ["/_app/hr", "/_app/hr/employees", …]
```

Dependencies are declared because HR **reads** cost centres (expenses) and **writes** journals (advanced accounting). Plans: `professional` and `enterprise` include `hr`; `starter` excludes it (or includes employees only, via a feature flag in `company_settings.hr`).

### 7.4 Route naming & document numbering

Route files follow the existing flat-with-dots convention:

```text
src/routes/_app.hr.tsx                    → /hr (dashboard, layout wrapper)
src/routes/_app.hr.employees.tsx          → /hr/employees
src/routes/_app.hr.employees.$employeeId.tsx
src/routes/_app.hr.attendance.tsx
src/routes/_app.hr.leaves.tsx
src/routes/_app.hr.payroll.tsx
src/routes/_app.hr.payroll.runs.$runId.tsx
src/routes/_app.hr.loans.tsx
src/routes/_app.hr.reports.tsx
src/routes/_app.hr.settings.tsx
```

Document numbers are generated by the backend (never the browser), using the same numbering service pattern as `next_journal_number` / `next_stock_*_number`:

| Document | Pattern | Section |
| :--- | :--- | :--- |
| Payroll run | `PAY-YYYYMM-####` | new `hr` numbering section |
| Employee code | `EMP-####` | `hr` |
| Loan | `LOAN-YYYY-####` | `hr` |
| Advance | `ADV-YYYY-####` | `hr` |
| Leave request | `LV-YYYY-####` | `hr` |
| Overtime | `OT-YYYY-####` | `hr` |
| Termination | `TRM-YYYY-####` | `hr` |

**Recommendation:** extend `DocumentNumberingSection` with `"hr"` and expose it in Settings → Document Numbering. If extending the union is deferred, map HR documents to the existing `finance` section and document the decision — but a dedicated section is cleaner and avoids prefix collisions with vouchers.

### 7.5 i18n namespace

```text
nav.section.hr              → "الموارد البشرية" / "Human Resources"
nav.hr_dashboard            → "لوحة الموارد البشرية"
nav.hr_employees            → "الموظفون"
hr.employees.title          → "الموظفون"
hr.payroll.run.status.posted→ "مُرحّل"
…
```

Rule: **no hard-coded Arabic or English strings inside HR components** — all copy flows through `useI18n()` with `t("hr.…")`, matching the rest of the app.

---

## 8. Complete Page List

Legend — **Composition** lists only existing shared components. **API** lists backend endpoints (`/hr/...`). **Phase** refers to §15.

### 8.1 Dashboard & organisation

| # | Route | Page | Composition | API | Roles | Phase |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | `/hr` | HR dashboard: headcount, payroll cost MTD, attendance today, pending approvals, leave liability | `PageHeader`-style section title + KPI cards (`Card`), `Recharts` charts, `StatusBadge`, `EmptyState`, `Spinner` | `GET /hr/dashboard` | owner, manager | 7 |
| 2 | `/hr/departments` | Department tree + CRUD | `ListPage` (table), `Modal` (create/edit), `FormGrid`/`FormSection`, `StatusBadge` | `GET/POST/PATCH /hr/departments` | owner, manager | 1 |
| 3 | `/hr/positions` | Positions/grades | `ListPage`, `Modal`, `FormGrid` | `/hr/positions` | owner, manager | 1 |
| 4 | `/hr/settings` | HR settings (working days, OT multipliers, proration, approvers, module toggles) | Master-detail settings shell (same pattern as `/settings` sections), `FormGrid`, `Switch`, `FormActions` | `GET/PUT /hr/settings` | owner | 1 |

### 8.2 Employees & contracts

| # | Route | Page | Composition | API | Roles | Phase |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 5 | `/hr/employees` | Employee register with filters (department, branch, status, position) | `RecordsView` (cards/list/table), `RecordsToolbarSurface`, `TableToolbar` filters, `Pagination`, `StatusBadge`, `RecordIdentityCell` | `GET /hr/employees` | owner, manager | 2 |
| 6 | `/hr/employees/new` | Create employee (sections: personal, job, bank, login link) | `FormGrid`, `FormSection`, `FormActions`, `Modal`-less full page | `POST /hr/employees` | owner, manager | 2 |
| 7 | `/hr/employees/$employeeId` | Employee 360: profile, contract, salary structure, attendance summary, leave balance, loans, documents, assets, payslips | `SegmentedTabs` + section panels, `DataTable` per tab, `StatusBadge`, `EmptyState` | `GET /hr/employees/:id` (+ sub-resources) | owner, manager (salary: see §13.4) | 2–7 |
| 8 | `/hr/employees/$employeeId/contracts` | Contract history & amendments | `ListPage` + `Modal` (wizard in `FormSection` blocks), `StatusBadge` | `/hr/employees/:id/contracts` | owner, manager | 2 |
| 9 | `/hr/employees/$employeeId/salary` | Salary structure (effective-dated) | `FormGrid`, `AmountInput`, `DataTable` of components | `/hr/employees/:id/components` | owner, manager, accountant | 2 |
| 10 | `/hr/documents` | Company-wide document register with expiry alerts | `RecordsView` + filters, `StatusBadge` (expiry tones), `EmptyState` | `/hr/documents` | owner, manager | 5 |
| 11 | `/hr/documents/types` | Document type catalogue | `ListPage`, `Modal` | `/hr/document-types` | owner | 5 |

### 8.3 Time & attendance

| # | Route | Page | Composition | API | Roles | Phase |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 12 | `/hr/attendance` | Attendance register (date range, department, status) | `RecordsView` table, `TableToolbar` (date range, department), `StatusBadge`, `Pagination` | `GET /hr/attendance` | owner, manager, warehouse | 3 |
| 13 | `/hr/attendance/daily` | Daily entry grid (one row per employee for a date) | `DataTable` with editable cells, `AmountInput`-style numeric inputs, `FormActions` sticky footer | `PUT /hr/attendance/bulk` | owner, manager | 3 |
| 14 | `/hr/attendance/import` | Import punches (CSV) with preview & errors | `Modal` (lg), `DataTable` preview, `EmptyState` | `POST /hr/attendance/import` | owner, manager | 3 (later) |
| 15 | `/hr/shifts` | Shift templates | `ListPage`, `Modal`, `FormGrid` | `/hr/shifts` | owner, manager | 3 |
| 16 | `/hr/shifts/roster` | Roster assignment (employee × date range) | `DataTable`, `Modal`, `SegmentedTabs` | `/hr/shifts/roster` | owner, manager | 3 |
| 17 | `/hr/overtime` | Overtime requests & approvals | `ListPage` + detail `Modal`, `StatusBadge`, `FormActions` | `/hr/overtime` | owner, manager | 3 |
| 18 | `/hr/holidays` | Holiday calendar | `ListPage`, `Modal`, `FormGrid` | `/hr/holidays` | owner, manager | 3 |

### 8.4 Leave

| # | Route | Page | Composition | API | Roles | Phase |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 19 | `/hr/leaves` | Leave requests register (my/team/all) | `RecordsView`, filters by status/type/employee, `StatusBadge` | `/hr/leaves` | owner, manager | 4 |
| 20 | `/hr/leaves/new` | New leave request | `Modal` (md) or full page, `FormGrid`, `FormSection`, date pickers, balance hint | `POST /hr/leaves` | owner, manager | 4 |
| 21 | `/hr/leaves/balances` | Balances & accrual ledger | `DataTable`, `TableToolbar` (year, type), `StatusBadge` | `/hr/leaves/balances` | owner, manager, accountant | 4 |
| 22 | `/hr/leaves/types` | Leave types & accrual rules | `ListPage`, `Modal`, `FormGrid` | `/hr/leave-types` | owner | 4 |

### 8.5 Payroll

| # | Route | Page | Composition | API | Roles | Phase |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 23 | `/hr/payroll` | Payroll overview: periods, last run, liabilities, quick actions | KPI `Card`s, `DataTable` of recent runs, `StatusBadge`, `EmptyState` | `GET /hr/payroll/overview` | owner, manager, accountant | 5 |
| 24 | `/hr/payroll/periods` | Payroll periods | `ListPage`, `Modal`, `StatusBadge` | `/hr/payroll/periods` | owner, accountant | 5 |
| 25 | `/hr/payroll/runs` | Payroll runs register | `RecordsView` table, filters (period, status), `StatusBadge` | `/hr/payroll/runs` | owner, manager, accountant | 5 |
| 26 | `/hr/payroll/runs/new` | Create run (select period, employees, scope) | `FormGrid`, `FormSection`, preview count | `POST /hr/payroll/runs` | owner, accountant | 5 |
| 27 | `/hr/payroll/runs/$runId` | Run workspace: summary, employee lines, exceptions, component drill-down, actions (calculate/review/approve/post/pay/reverse) | `SegmentedTabs`, KPI strip, `DataTable`, `StatusBadge`, `Modal` (confirm + reason), `FormActions` | `/hr/payroll/runs/:id` + `/calculate|/approve|/post|/pay|/reverse` | owner, manager, accountant | 5–6 |
| 28 | `/hr/payroll/runs/$runId/lines/$lineId` | Line detail: components, attendance, adjustments | `Modal` (lg) or drawer, `DataTable`, `FormGrid` | `/hr/payroll/runs/:id/lines/:lineId` | owner, manager, accountant | 5 |
| 29 | `/hr/payroll/components` | Salary component catalogue | `ListPage`, `Modal`, `FormGrid`, `SegmentedTabs` (earning/deduction/employer) | `/hr/payroll/components` | owner, accountant | 5 |
| 30 | `/hr/payroll/adjustments` | Adjustments queue (bonus/penalty/correction) | `ListPage` + `Modal`, `AmountInput`, `StatusBadge` | `/hr/payroll/adjustments` | owner, accountant | 5 |
| 31 | `/hr/payroll/payslips` | Payslip browser + bulk PDF | `RecordsView`, `TableToolbar`, print/export actions | `/hr/payroll/payslips` | owner, manager, accountant | 7 |

### 8.6 Loans, termination, assets, performance

| # | Route | Page | Composition | API | Roles | Phase |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 32 | `/hr/loans` | Loans & advances register | `RecordsView`, filters (status, employee), `StatusBadge` | `/hr/loans` | owner, manager, accountant | 6 |
| 33 | `/hr/loans/new` | New loan/advance | `Modal` (md), `AmountInput`, `FormGrid` | `POST /hr/loans` | owner, accountant | 6 |
| 34 | `/hr/loans/$loanId` | Loan detail: schedule, recoveries, settlement | `DataTable` schedule, `StatusBadge`, `FormActions` | `/hr/loans/:id` | owner, accountant | 6 |
| 35 | `/hr/terminations` | Terminations register | `ListPage`, `StatusBadge` | `/hr/terminations` | owner, manager | 6 |
| 36 | `/hr/terminations/new` | Termination wizard (clearance checklist) | `Modal` (lg) with `FormSection` steps, `FormActions` | `POST /hr/terminations` | owner | 6 |
| 37 | `/hr/assets` | Employee asset custody | `RecordsView`, `Modal` (assign/return), `StatusBadge` | `/hr/assets` | owner, manager, warehouse | 5 |
| 38 | `/hr/performance` | Review cycles (optional flag) | `ListPage`, `Modal`, `SegmentedTabs` | `/hr/performance` | owner, manager | 8 |

### 8.7 Reports

| # | Route | Page | Composition | API | Roles |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 39 | `/hr/reports` | Report hub (cards per report) | Card grid, `EmptyState` | `GET /hr/reports` | owner, manager, accountant |
| 40 | `/hr/reports/payroll-register` | Payroll register (per run, per employee) | `DataTable`, `TableToolbar`, export/print | `/hr/reports/payroll-register` | owner, accountant |
| 41 | `/hr/reports/payroll-summary` | Payroll summary by department / cost centre | `DataTable`, charts | `/hr/reports/payroll-summary` | owner, accountant |
| 42 | `/hr/reports/bank-transfer` | Bank transfer file (WPS-style) | `DataTable`, export | `/hr/reports/bank-transfer` | owner, accountant |
| 43 | `/hr/reports/attendance` | Attendance & lateness summary | `DataTable`, charts | `/hr/reports/attendance` | owner, manager |
| 44 | `/hr/reports/leave` | Leave balances & usage | `DataTable` | `/hr/reports/leave` | owner, manager |
| 45 | `/hr/reports/loans` | Loan aging & outstanding | `DataTable` | `/hr/reports/loans` | owner, accountant |
| 46 | `/hr/reports/headcount` | Headcount & turnover | charts + `DataTable` | `/hr/reports/headcount` | owner, manager |
| 47 | `/hr/reports/statutory` | Social insurance & tax liabilities | `DataTable` | `/hr/reports/statutory` | owner, accountant |
| 48 | `/hr/reports/eos-liability` | End-of-service liability | `DataTable` | `/hr/reports/eos` | owner, accountant |
| 49 | `/hr/reports/payroll-reconciliation` | Payroll ↔ GL reconciliation | `DataTable` with variance column, `StatusBadge` | `/hr/reports/reconciliation` | owner, accountant |

---

## 9. UI/UX Guidelines

### 9.1 The three-layer rule (from the mandatory UI guidelines)

```text
Layer 0 Tokens      → src/styles.css, src/design/tokens.ts, src/design/styles.ts
Layer 1 Primitives  → src/components/ui/*        (Button, Input, Modal, DataTable, StatusBadge, AmountInput…)
Layer 2 Patterns    → src/components/vortex-ui/*  (TableToolbar, FormGrid, FormField, FormSection…)
Layer 3 Pages       → src/routes/_app.hr.*.tsx    (data + copy only)
```

HR pages must **not** contain bespoke Tailwind styling for tables, dialogs or fields. If a need arises that the system cannot express, the component is extended in `ui/` or `vortex-ui/` and then used everywhere — never forked inside HR.

### 9.2 Component map (use only these)

| Need | Component | Notes |
| :--- | :--- | :--- |
| List with toolbar, filters, states, pagination | `ListPage` | Preferred for simple CRUD lists (departments, positions, shifts, components, holidays). |
| List with cards / list / table modes | `RecordsView` + `RecordsToolbarSurface` + `RecordsSkeleton` + `RecordsEmpty` | Preferred for registers (employees, payroll runs, leaves, loans, documents, assets). Persist mode per screen (existing behaviour). |
| Tables | `DataTable` | Wrap in `<div className="panel-elevated -mx-1 sm:mx-0">`. Never `overflow-hidden` on the parent. Responsive `minWidth`: 440/560/720/960. |
| Search / filter / sort / column chooser | `TableToolbar` + `column-registry` | Register HR columns in `src/lib/records/registries.ts` (declarations only). |
| Paging | `Pagination` (offset UI) or "load more" | Use **keyset paging** on the server for attendance and payroll lines (large sets). |
| Create / edit dialogs | `Modal` | `size="md"` for single-record forms, `size="lg"` for multi-section, `mobile="auto"` → bottom sheet. |
| Long forms | `FormGrid` (`cols={1\|2\|3}`), `FormSection`, `FormField`, `FormActions` | Employee/contract/payroll-run forms use `FormSection` blocks. |
| Money input | `AmountInput` | Currency-aware, digit-normalisation for Arabic-Indic numerals. |
| Status | `StatusBadge` with `tone` | Mapping in §9.4. Never hand-rolled pills. |
| Empty / loading / error | `EmptyState`, `Spinner`, `RecordsSkeleton`, `QueryErrorState` | Empty states always offer the primary action (e.g. "Add employee"). |
| Tabs inside a page | `SegmentedTabs` | Employee 360, payroll run workspace, component catalogue. |
| Row identity | `RecordIdentityCell` | Employee name + code avatar, consistent with customers/products. |
| Destructive confirmation | `Modal` + `FormActions` + reason field | Posting reversal, termination, cancellation — reason is required. |
| Print / PDF | Existing printing engine (`UnifiedDocumentData` + template registry) | Payslips and final settlements reuse document templates. |

### 9.3 Page anatomy (standard)

```text
┌──────────────────────────────────────────────────────────────┐
│ Section title + subtitle + primary action (right / end)      │  ← page header
├──────────────────────────────────────────────────────────────┤
│ KPI strip (optional)  — 4–5 cards, one-click filters         │
├──────────────────────────────────────────────────────────────┤
│ RecordsToolbarSurface: search · filters · sort · columns     │
├──────────────────────────────────────────────────────────────┤
│ RecordsView (cards | list | table) / DataTable               │
│   loading → skeletons · empty → EmptyState · error → retry   │
├──────────────────────────────────────────────────────────────┤
│ Pagination / load-more + "showing X of Y"                    │
└──────────────────────────────────────────────────────────────┘
```

### 9.4 Status → tone mapping

| Status | Tone | Meaning |
| :--- | :--- | :--- |
| `DRAFT`, `CALCULATED` | `neutral` | Not final |
| `SUBMITTED`, `REVIEWED`, `PENDING` | `info` | In progress |
| `APPROVED` | `warning` | Ready, not yet posted |
| `POSTED`, `PAID`, `CLOSED`, `ACTIVE` | `success` | Completed |
| `REJECTED`, `CANCELLED`, `REVERSED`, `TERMINATED`, `ABSENT` | `danger` | Negative / terminal |
| `ON_LEAVE`, `SUSPENDED`, `PARTIALLY_PAID` | `warning` | Attention |
| Document expiry | `danger` (expired), `warning` (≤30 days), `neutral` (valid) | Derived, not stored |

### 9.5 UX rules specific to HR

1. **Confidentiality in the UI.** Salary cells and salary tabs are rendered only when the API reports `canViewSalary` — the server strips the fields, so the UI cannot "accidentally" show them.
2. **Two-step posting.** "Post payroll" opens a confirmation modal listing totals, period, and the target journal entry; it requires an explicit confirm. Reversal requires a typed reason.
3. **Never editable after posting.** In a `POSTED` run, all monetary fields render read-only with an explanatory `Hint`. No disabled-looking-but-editable fields.
4. **Exceptions first.** The run workspace shows an exception panel above the lines table (missing bank, negative net, no contract, loan over-recovery). The user sees problems before totals.
5. **Bilingual & RTL.** All labels via `t()`; date/amount formatting via `format`/`format-preferences`; layouts must use logical properties (start/end) so RTL mirrors correctly. Test each HR screen in both directions.
6. **Mobile.** Attendance entry is the primary mobile use case: bottom sheet → one employee per row, big numeric inputs, sticky save. Payroll approval is desktop-first.
7. **No new colours.** Use semantic tokens and `--tone-*`; no hex values inside HR components.
8. **Accessibility.** Every dialog has a title, focus trap via `Modal`, keyboard-accessible table actions, and `aria-live` on save results.

### 9.6 Column registry entries to declare

`HR_EMPLOYEES_COLUMNS`, `HR_PAYROLL_RUNS_COLUMNS`, `HR_PAYROLL_LINES_COLUMNS`, `HR_ATTENDANCE_COLUMNS`, `HR_LEAVES_COLUMNS`, `HR_LOANS_COLUMNS`, `HR_DOCUMENTS_COLUMNS`. Follow the existing convention: the naming column and the actions column are essential; technical identifiers and salary columns start hidden.

---

## 10. Module Relationships

### 10.1 Dependency position (ADR-007)

```text
L0  shared-light (time, numbering, errors)
L1  identity
L2  catalog
L3  partners
L4  inventory
L5  stock
L6  expenses
L7  sales
L8  purchasing
L9  accounting
L10 treasury
L11 milling
L12 production
L13 HR  ← new: may call accounting (L9) and treasury (L10); nothing calls HR upward except transport/reports
```

HR sits at the top because it **consumes** accounting and treasury. Reports may read HR; HR must not import reports. This keeps the dependency graph acyclic.

### 10.2 Relationship matrix

| Existing module | Direction | Contract | What flows |
| :--- | :--- | :--- | :--- |
| **identity** | HR → identity | `IdentityRepository.hasRole`, `ServerSession` | Authorisation; optional employee↔user link; deactivating a user on termination (audited). |
| **accounting** | HR → accounting | `AccountingService.createJournalEntryInner`, `reverseJournalEntryInner` | Accrual, settlement, statutory payments, loan disbursement, EOS. Source types `hr_*`. |
| **treasury** | HR → treasury | Payment voucher / bank-cash resolution, payment method catalogue | Salary payment per cashbox/bank/wallet/cheque; no duplicate cash logic in HR. |
| **expenses** | HR ↔ expenses | `expense_cost_centers`, `expense_projects`, `employee_id` FK | Cost-centre dimension reuse; employee reimbursements remain in expenses; payroll is *not* an expense entry. |
| **catalog** | HR → catalog | Document numbering, currency/symbol helpers | HR document numbers; currency snapshot. |
| **inventory / warehouses** | HR → inventory | `warehouses` (branch) | Employee branch; payroll allocation by branch. |
| **stock** | none | — | No stock impact from payroll. |
| **sales** | none directly | — | Optional later: sales commission as a payroll earning, sourced from sales aggregates. |
| **purchasing** | none | — | Suppliers unaffected. |
| **production** | HR → production (indirect) | Account `5251` (production labour), cost centre | Direct labour cost absorption; payroll remains period expense unless allocated. |
| **milling** | HR → milling (indirect) | Account `5351` (milling labour), cost centre | Milling labour cost reporting. |
| **reports** | reports → HR | Report provider contracts (`IDataProvider`) | Payroll/attendance/leave datasets, CSV/PDF export. |
| **printing** | HR → printing | `UnifiedDocumentData`, template registry | Payslip, final settlement, custody acknowledgement. |
| **notifications** | HR → notifications | Existing alert patterns | Document expiry, payroll approval pending, loan arrears. |
| **audit_logs** | HR → audit | `insertAudit` | Every state transition and salary change. |
| **platform / plans** | platform → HR | `SYSTEM_MODULES`, plan module lists | Entitlement and nav gating. |
| **settings** | HR → settings | `company_settings` | Currency, numbering, HR JSON block. |
| **backup** | backup → HR | Schema-level | HR tables included in backup/restore automatically. |
| **statements** | statements → HR (read) | `statements/engine` adapters | New adapters: employee loan statement, payroll statement. |

### 10.3 Interaction diagram

```mermaid
flowchart TB
    subgraph HR["HR Domain (L13)"]
        EMP[Employees & Contracts]
        TIME[Attendance / Leave / Shifts]
        PAY[Payroll Runs]
        LOAN[Loans & Advances]
        TERM[Termination]
    end
    subgraph FIN["Financial Core"]
        ACC[Accounting Service]
        JV[(journal_entries / journal_lines)]
        TRE[Treasury]
    end
    subgraph BASE["Base Data"]
        ID[Identity & Roles]
        EX[Expenses: cost centers]
        CAT[Catalog: numbering]
        WH[Warehouses / Branches]
    end
    TIME --> PAY
    EMP --> PAY
    LOAN --> PAY
    PAY --> ACC
    ACC --> JV
    PAY --> TRE
    TRE --> ACC
    TERM --> PAY
    ACC --> JV
    EMP --> ID
    EMP --> EX
    EMP --> WH
    PAY --> CAT
```

---

## 11. Payroll Accounting Integration

### 11.1 Non-negotiable rules

1. **All journal entries are created by `AccountingService`.** No HR code inserts into `journal_entries`/`journal_lines`; no new SQL posting functions (ADR-002/008).
2. **One accrual entry per posted run**, identified by `source_type = 'hr_payroll_run'`, `source_id = <run_id>`, `is_system = true`. A partial unique index on `(source_type, source_id)` makes a second accrual impossible.
3. **Settlement entries are separate** and reference the payment document (`source_type = 'hr_payroll_payment'`, `source_id = <payment_id>`), never the run.
4. **The entry date is the run's accounting date** (default: period end, configurable to pay date), and `assertPeriodOpen` applies. A closed fiscal period blocks posting — payroll does not get an exception.
5. **Every line carries `partner_type = 'EMPLOYEE'` and `partner_id = employee_id`** for net-pay, receivable and statutory lines, so the general ledger can be filtered per employee where it matters.
6. **All amounts are rounded to 2 decimals per line** and totals are recomputed from lines (`roundN` in the accounting repository); the run header totals must equal the journal entry totals, asserted before posting.
7. **Idempotency:** `post`, `pay`, `reverse` accept an `idempotencyKey`; a repeated call returns the existing result instead of creating a second entry.

### 11.2 The payroll cycle in accounting terms

```mermaid
flowchart LR
    A[Attendance / Leave / Adjustments] --> B[Calculate run]
    B --> C[Review exceptions]
    C --> D[Approve]
    D --> E[POST → Accrual journal]
    E --> F[PAY → Settlement journals]
    F --> G[Statutory payments]
    E -.-> H[Reverse & re-run if wrong]
```

| Step | Document | Accounting effect |
| :--- | :--- | :--- |
| Loan disbursed (before cycle) | `hr_loans` | Dr Employee receivable · Cr Cash/Bank |
| Advance paid mid-cycle | `hr_loans` (type `ADVANCE`) | Dr Employee receivable · Cr Cash/Bank |
| Payroll calculated | `hr_payroll_runs` (DRAFT→CALCULATED) | none |
| Payroll posted | `hr_payroll_runs` (POSTED) | **Accrual entry** (P-01) |
| Payroll paid | `hr_payroll_payments` | **Settlement entry** (P-02) |
| Social insurance paid | statutory payment | **P-03** |
| Income tax paid | statutory payment | **P-04** |
| Loan recovered | `hr_payroll_lines` | Inside P-01 (credits receivable) |
| Termination settlement | `hr_terminations` + final run | **P-05** |
| Correction | reversal + new run | **P-06** |

### 11.3 Posting rules (P-series, mapped to the project's T-series style)

#### P-01 — Payroll accrual (on POST)

```text
Debit
  5221  رواتب                                Σ basic + fixed allowances + bonuses + overtime + arrears
        (or 5251 أجور عمالة الإنتاج / 5351 عمالة خدمة الطحن when the department is allocated
         to production or milling — allocation is per cost centre, see §11.5)
  5231  مكافآت وتأمينات اجتماعية             employer social insurance + employer contributions

Credit
  2222  رواتب مستحقة الدفع                   Σ net pay per employee (partner = employee)
  2223  تأمينات اجتماعية — حصة الموظف        employee social insurance withheld (partner = employee)
  2225  ضريبة كسب/دخل مستحقة                 income tax withheld (partner = employee)
  1232  سلف وقروض الموظفين                   loan/advance instalments recovered (partner = employee)
  2226  خصومات مستحقة لجهات أخرى             union, court order, other third-party deductions (if used)
  4912  إيرادات جزاءات وخصومات               disciplinary fines treated as income (optional policy)
```

Balance check: `Σ debits = Σ credits` by construction — net pay is derived as gross minus every credit on the employee's line.

#### P-02 — Salary payment (on PAY, per method/batch)

```text
Debit   2222  رواتب مستحقة الدفع            amount paid
Credit  1101  النقدية بالصندوق                (cash)
        1111  حسابات البنوك                   (bank transfer)
        1131  المحافظ الإلكترونية             (wallet)
        1221  أوراق قبض — شيكات برسم التحصيل  (cheque)
```

One entry per payment batch (cash + bank + wallet), each with `source_type='hr_payroll_payment'`. If payment is made through treasury vouchers, HR calls the treasury use case so the voucher, the cash-book movement and the journal entry are produced by **one** transaction.

#### P-03 — Social insurance settlement

```text
Debit   2223  تأمينات اجتماعية — حصة الموظف
        2224  تأمينات اجتماعية — حصة المنشأة
Credit  1101/1111/1131  طريقة الدفع
```

#### P-04 — Income tax settlement

```text
Debit   2225  ضريبة كسب/دخل مستحقة
Credit  1101/1111/1131
```

#### P-05 — Employee loan disbursement / advance

```text
Debit   1232  سلف وقروض الموظفين
Credit  1101/1111/1131
```

Recovery is **not** a separate entry: it is a credit inside P-01 that reduces `1232`. This is deliberate — a loan instalment is a **payroll deduction**, not a cash movement, and must reconcile with the payslip.

#### P-06 — End-of-service benefit (EOS)

```text
Monthly provision (optional policy):
Debit   5241  مكافأة نهاية الخدمة (مصروف)
Credit  2227  مخصص مكافأة نهاية الخدمة (التزام)

On settlement:
Debit   2227  مخصص مكافأة نهاية الخدمة
Debit   5241  مكافأة نهاية الخدمة (any shortfall)
Credit  2229  مستحقات نهاية الخدمة (then paid) / or directly cash
```

#### P-07 — Reversal

`reverseJournalEntryInner` on the accrual entry (reason required), run status → `REVERSED`, then a corrected run is created. Payments already made are **not** reversed automatically: the API blocks reversal when `total_paid > 0` and requires an explicit recoverable-payment step.

### 11.4 Worked example (illustrative numbers)

Employee: basic 100,000 · housing 20,000 · transport 10,000 · overtime 5,000 · social insurance employee 6% · employer 9% · tax 2,000 · loan instalment 8,000.

| Component | Amount | Effect |
| :--- | ---: | :--- |
| Basic | 100,000 | earning |
| Housing | 20,000 | earning |
| Transport | 10,000 | earning |
| Overtime | 5,000 | earning |
| **Gross** | **135,000** | |
| Social insurance (employee) | (7,500) | credit 2223 |
| Income tax | (2,000) | credit 2225 |
| Loan instalment | (8,000) | credit 1232 |
| **Net pay** | **117,500** | credit 2222 |
| Employer social insurance | 9,000 | debit 5231 / credit 2224 |

```text
P-01
Dr 5221 رواتب                                 135,000
Dr 5231 مكافآت وتأمينات اجتماعية                9,000
   Cr 2222 رواتب مستحقة الدفع                             117,500
   Cr 2223 تأمينات اجتماعية — حصة الموظف                    7,500
   Cr 2225 ضريبة كسب/دخل مستحقة                             2,000
   Cr 1232 سلف وقروض الموظفين                               8,000
   Cr 2224 تأمينات اجتماعية — حصة المنشأة                   9,000
```

Totals: debit 144,000 = credit 144,000. ✓

```text
P-02
Dr 2222 رواتب مستحقة الدفع                     117,500
   Cr 1111 حسابات البنوك                                  117,500
```

### 11.5 Cost-centre / department allocation

**Design decision.** A run line carries a `cost_center_id` snapshot (from the employee's department mapping or explicit override). The accrual entry is generated **per cost centre group**, producing one debit line per cost centre rather than a single blended line:

```text
Dr 5221 (cost centre = الإدارة)           80,000
Dr 5251 (cost centre = خط الإنتاج)        40,000
Dr 5351 (cost centre = المطحنة)           15,000
   Cr 2222 …                                          117,500
   Cr 2223 …                                            7,500
   …
```

This requires the `cost_center_id` column on `journal_lines` (§6.5). Without it, GL reporting by cost centre would only be possible from HR tables, which would fragment the accounting model — hence the column addition is a **P0 prerequisite for Phase 6**, not an optional nicety.

### 11.6 Integration contract (backend shapes)

```text
POST /hr/payroll/runs/:id/calculate  → { run, totals, exceptions[] }
POST /hr/payroll/runs/:id/approve    → { run }
POST /hr/payroll/runs/:id/post       → { run, journalEntryId, entryNumber }   (P-01)
POST /hr/payroll/runs/:id/pay        → { payments[], journalEntryIds[] }       (P-02)
POST /hr/payroll/runs/:id/reverse    → { run, reversalEntryId }                (P-07)
POST /hr/loans/:id/disburse          → { loan, journalEntryId }                (P-05)
POST /hr/statutory/:id/pay           → { journalEntryId }                      (P-03/P-04)
```

Inside the service, every one of these is wrapped in a single `withTransaction`, performing `authorize` → domain validation → repository writes → `AccountingService.createJournalEntryInner` → audit → commit. A failure at any step rolls back the document and the entry together.

### 11.7 What HR must *not* do

- ❌ Create an `hr_journal_entries` table or a parallel ledger of balances.
- ❌ Post payroll via a raw `INSERT` into `journal_lines`.
- ❌ Store account codes on each payroll component **and** hard-code them in the engine — the mapping lives in data (`hr_salary_components.account_code`) resolved and validated against `accounts.code` at posting time.
- ❌ Record the payroll as an `expense_entries` row. Payroll and expenses are **different documents** that both produce journal entries. To prevent double counting, the salaries expense category (`5221`) should be marked "not for manual expense entry for periods already covered by a payroll run"; the reconciliation report (§14) detects overlaps.

---

## 12. Chart of Accounts Review

### 12.1 Existing accounts relevant to payroll (verified from the seeded chart)

| Code | Arabic name | Type | Postable | System | Current use |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `2200` | الالتزامات المستحقة والقروض قصيرة الأجل | LIABILITY | No (header) | Yes | Group for accrued liabilities |
| `2221` | مصروفات مستحقة الدفع | LIABILITY | Yes | Yes | Shared accrual; mapped as `EMPLOYEE_PAYABLE` in expenses |
| `5200` | أجور ورواتب ومنافع العاملين | EXPENSE | No (header) | Yes | Group |
| `5211` | أجور تشغيلية عامة | EXPENSE | Yes | Yes | General operating wages (not attributable to a shift) |
| `5221` | رواتب | EXPENSE | Yes | Yes | Salaries (renamed from «رواتب إدارية» by migration `20261207000001`) |
| `5231` | مكافآت وتأمينات اجتماعية | EXPENSE | Yes | Yes | Bonuses & social insurance |
| `5251` | أجور عمالة الإنتاج | EXPENSE | Yes | Yes | Direct production labour (scope `MANUFACTURING`) |
| `5351` | عمالة خدمة الطحن | EXPENSE | Yes | Yes | Milling service labour (scope `MILLING_SERVICE`) |
| `5250`, `5350` | تكاليف التصنيع / خدمة الطحن | EXPENSE | No (header) | Yes | Group headers |
| `1101` | النقدية بالصندوق | ASSET | Yes | Yes | Cash settlement (reconciliation required) |
| `1111` | حسابات البنوك | ASSET | Yes | Yes | Bank settlement (reconciliation required) |
| `1131` | المحافظ الإلكترونية | ASSET | Yes | Yes | Wallet settlement (reconciliation required) |
| `1221` | أوراق قبض — شيكات برسم التحصيل | ASSET | Yes | Yes | Cheque settlement (reconciliation required) |
| `4911` | إيرادات أخرى | REVENUE | Yes | No | Manual other income |
| `5911` | مصروفات متنوعة | EXPENSE | Yes | Yes | System settlement account |
| `5921` | فاقد وتلف | EXPENSE | Yes | Yes | Inventory loss |

### 12.2 Gaps found by the review

| # | Gap | Impact | Resolution |
| :--- | :--- | :--- | :--- |
| 1 | **No dedicated net-pay payable account.** Payroll would reuse `2221` (shared accrued expenses), mixing salaries with utilities and other accruals. | Cannot reconcile payroll liability alone; audit noise. | **Add `2222` "رواتب مستحقة الدفع"** under `2200`, `LIABILITY`, `is_postable = true`, `is_system = true`. |
| 2 | **No employee social-insurance liability split.** Employee and employer shares have different settlement rules. | Cannot produce statutory returns per share. | **Add `2223`** (employee share) and **`2224`** (employer share). |
| 3 | **No payroll tax liability.** Income tax (`كسب العمل`) is not represented. | Statutory non-compliance risk. | **Add `2225` "ضريبة كسب/دخل مستحقة"**. |
| 4 | **No third-party deduction liability.** Court orders, union fees, insurance premiums deducted from pay. | Deductions would be dumped into net pay. | **Add `2226` "خصومات مستحقة لجهات أخرى"** (used only when configured). |
| 5 | **No employee receivable.** Loans/advances have no asset account; `1132` is explicitly *supplier* advances. | Loans would be expensed, hiding recoverable assets. | **Add `1232` "سلف وقروض الموظفين"** under `1200` (ASSET), `requires_reconciliation = true`. |
| 6 | **No EOS provision.** End-of-service benefit has no expense or liability account. | Understated liabilities at exit. | **Add `5241` "مكافأة نهاية الخدمة"** (EXPENSE) and **`2227` "مخصص مكافأة نهاية الخدمة"** (LIABILITY). |
| 7 | **`2229` "مستحقات نهاية الخدمة"** is needed between provision and payment. | Clean cut-off. | **Add `2229`** (LIABILITY) — optional but recommended. |
| 8 | **`4912` "إيرادات جزاءات وخصومات"** for disciplinary fines, if the company treats fines as income. | Policy choice; otherwise credit `5221` (contra-expense). | **Add `4912`** behind a settings flag. |
| 9 | **No cost centre on journal lines.** The single most important reporting gap. | Payroll and expense allocation cannot be reported from the GL. | **Add nullable `cost_center_id` / `project_id` to `journal_lines`** (§6.5). |
| 10 | **`5221` is named "رواتب" only.** Components like overtime and allowances all land there. | Acceptable for the P&L summary, insufficient for analysis. | Add **optional child accounts** `5221.1`? — *No*: the code format is a contract of 4-digit codes. Instead, analysis comes from `hr_payroll_line_components`, and the P&L uses `5221`. Document explicitly. |

### 12.3 Proposed additions (complete list)

| Code | Arabic name | English | Type | Parent | Postable | System | Rec. | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `2222` | رواتب مستحقة الدفع | Net Salaries Payable | LIABILITY | `2200` | Yes | Yes | No | Credit on accrual, debit on payment. Partner = employee. |
| `2223` | تأمينات اجتماعية — حصة الموظف | Social Insurance — Employee | LIABILITY | `2200` | Yes | Yes | No | Withheld from gross. |
| `2224` | تأمينات اجتماعية — حصة المنشأة | Social Insurance — Employer | LIABILITY | `2200` | Yes | Yes | No | Employer contribution expense. |
| `2225` | ضريبة كسب/دخل مستحقة | Payroll Income Tax Payable | LIABILITY | `2200` | Yes | Yes | No | Withheld from gross. |
| `2226` | خصومات مستحقة لجهات أخرى | Third-party Deductions Payable | LIABILITY | `2200` | Yes | Yes | No | Only when configured. |
| `2227` | مخصص مكافأة نهاية الخدمة | End-of-Service Provision | LIABILITY | `2200` | Yes | Yes | No | Provision policy. |
| `2229` | مستحقات نهاية الخدمة | End-of-Service Payable | LIABILITY | `2200` | Yes | Yes | No | On termination. |
| `1232` | سلف وقروض الموظفين | Employee Advances & Loans | ASSET | `1200` | Yes | Yes | Yes | Recoverable, reconciled per employee. |
| `5241` | مكافأة نهاية الخدمة | End-of-Service Expense | EXPENSE | `5200` | Yes | Yes | No | Provision / settlement. |
| `4912` | إيرادات جزاءات وخصومات | Fines & Deductions Income | REVENUE | `4900` | Yes | No | No | Optional policy. |

> **Invariant:** no existing code is renamed, re-typed or re-parented. The migration only inserts new rows and wires `parent_id` by code lookup (the same idempotent `ON CONFLICT (code)` pattern used by `03_chart_of_accounts.sql`). `costing_scope` for all new accounts is `GENERAL` (inherited from parent `2200`/`1200`/`5200`).

### 12.4 Component → account mapping (data, not code)

`hr_salary_components` carries an `account_code` per component; the engine validates every code against `accounts` (`is_active`, `is_postable`, type `EXPENSE` for earnings) **before** posting and refuses to post with a dedicated error message, instead of letting the journal fail with "account code does not exist".

| Component type | Default account | Notes |
| :--- | :--- | :--- |
| Basic salary | `5221` (or `5251`/`5351` by cost centre) | Allocation may override per cost centre. |
| Housing / transport / other allowances | `5221` | Period expense. |
| Overtime | `5221` (or `5251` for production OT) | Multiplier applied before mapping. |
| Bonus / incentive | `5221` or `5231` | Company policy; default `5231`. |
| Employer social insurance | `5231` | Credit `2224`. |
| Employee social insurance | (no expense) | Liability `2223`. |
| Income tax | (no expense) | Liability `2225`. |
| Loan instalment | (no expense) | Credit `1232`. |
| EOS provision | `5241` | Credit `2227`. |
| Fines | Credit `4912` (or contra `5221`) | Flag-controlled. |

### 12.5 Mapping table consistency

The expenses module already has `expense_ledger_account_mappings` with role `EMPLOYEE_PAYABLE → 2221`. HR should **not** alter that mapping (it serves reimbursements). Instead, add an `hr_ledger_account_mappings` table or an `hr` JSON block in `company_settings` with roles: `NET_PAY`, `SI_EMPLOYEE`, `SI_EMPLOYER`, `INCOME_TAX`, `OTHER_DEDUCTION`, `EMPLOYEE_LOAN`, `EOS_PROVISION`, `EOS_PAYABLE`, `FINES_INCOME`. This mirrors the existing pattern and keeps account selection editable by the owner without touching code.

---

## 13. Roles & Permissions

### 13.1 Constraint: the existing role model is a fixed enum

`app_role = owner | manager | accountant | cashier | warehouse`, used by:
`ROUTE_ACCESS`, `ROUTE_REGISTRY.requiredRoles`, backend `hasRole()`, RLS helpers.

Adding an `hr` role to the enum is a **schema migration plus a wide behavioural change** (every role check, every plan, every RLS policy). Recommendation: **do not add a role in v1.** Instead:

1. Keep the five roles as the coarse gate (page-level access).
2. Add a **capability layer** for HR-specific authority (who may approve leave, who may approve payroll, who may see salaries) stored in `hr_role_grants (user_id, capability, granted_by, granted_at)` and enforced by the backend `authorize(session, capability, resource)`.
3. Expose the grants in `/settings?section=users` (existing users screen) as an HR panel — not a new user-management system.

> This preserves ADR-005 (capabilities in backend) without destabilising the global role model, and gives the owner the flexibility a real HR module needs (e.g. a manager who approves leave but must not see salaries).

### 13.2 Capability catalogue

| Capability | Meaning | Default holders |
| :--- | :--- | :--- |
| `hr.employee.view` | View employee directory (non-salary fields) | owner, manager |
| `hr.employee.manage` | Create/edit employees, contracts, documents | owner, manager |
| `hr.salary.view` | View salary structure, payslips, payroll lines | owner, manager, accountant |
| `hr.salary.manage` | Change salary components / amounts | owner |
| `hr.attendance.record` | Enter/import attendance | owner, manager, warehouse |
| `hr.attendance.approve` | Approve overtime / attendance corrections | owner, manager |
| `hr.leave.request` | Submit leave on behalf | owner, manager |
| `hr.leave.approve` | Approve/reject leave | owner, manager (+ granted) |
| `hr.payroll.prepare` | Create/calculate/review runs | owner, accountant |
| `hr.payroll.approve` | Approve runs (segregation of duties) | owner (+ granted, never the preparer) |
| `hr.payroll.post` | Post to accounting | owner, accountant |
| `hr.payroll.pay` | Execute payment | owner, accountant |
| `hr.payroll.reverse` | Reverse a posted run | owner |
| `hr.loan.manage` | Create/disburse/restructure loans | owner, accountant |
| `hr.termination.manage` | Terminate and settle | owner |
| `hr.settings.manage` | HR settings, components, leave types | owner |
| `hr.reports.view` | HR reports & dashboard | owner, manager, accountant |

### 13.3 Segregation of duties (enforced in the use case)

| Rule | Enforcement |
| :--- | :--- |
| The preparer of a run cannot approve it. | `approve()` rejects `session.userId === run.calculated_by` unless the user is `owner` **and** the company setting `allowOwnerSelfApproval` is true. |
| Posting requires approval. | `post()` rejects unless `status = APPROVED`. |
| Reversal requires a reason and a distinct permission. | `reverse()` requires `hr.payroll.reverse` + non-empty reason. |
| Paying requires posting. | `pay()` rejects unless `status = POSTED`. |
| Payroll cannot be posted twice. | Unique index + status check. |
| Salary changes are audited with before/after. | `audit_logs` entry `hr.salary.changed` with component snapshot. |

### 13.4 Salary confidentiality (technical design)

RLS cannot hide *columns*; it hides *rows*. Because employees live in one table, salary secrecy must be enforced in two places:

1. **API-level field stripping** — `GET /hr/employees` and `/hr/employees/:id` return salary fields only if the session holds `hr.salary.view`. Otherwise the DTO omits them (not `null`, omitted) and the UI receives `canViewSalary: false`.
2. **Separate salary endpoint** — `/hr/employees/:id/salary` and `/hr/payroll/*` require `hr.salary.view` at the controller/guard level; a client cannot obtain salary data by calling a "hidden" endpoint.
3. **RLS backstop** — `hr_payroll_lines`, `hr_payroll_line_components`, `hr_employee_components` use `is_staff()` for read **but** the backend never uses the user's JWT for salary reads; it authorises explicitly first. (Per ADR-005, RLS remains as defence in depth.)
4. **Audit reads** — every salary view via the salary endpoint is logged (`hr.salary.viewed`) when `company_settings.hr.auditSalaryViews` is true.

### 13.5 Route access matrix

| Route | owner | manager | accountant | cashier | warehouse |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `/hr` | ✅ | ✅ | — | — | — |
| `/hr/employees` | ✅ | ✅ | view only | — | — |
| `/hr/employees/$id` | ✅ | ✅ | no salary | — | — |
| `/hr/employees/$id/salary` | ✅ | ✅ | ✅ | — | — |
| `/hr/departments`, `/hr/positions` | ✅ | ✅ | — | — | — |
| `/hr/attendance` | ✅ | ✅ | read | — | ✅ |
| `/hr/attendance/daily` | ✅ | ✅ | — | — | — |
| `/hr/shifts`, `/hr/shifts/roster` | ✅ | ✅ | — | — | read |
| `/hr/overtime` | ✅ | ✅ | — | — | — |
| `/hr/leaves` | ✅ | ✅ | — | — | — |
| `/hr/leaves/balances` | ✅ | ✅ | read | — | — |
| `/hr/leaves/types` | ✅ | — | — | — | — |
| `/hr/payroll` … `/hr/payroll/runs/*` | ✅ | read | ✅ | — | — |
| `/hr/payroll/components` | ✅ | — | ✅ | — | — |
| `/hr/payroll/adjustments` | ✅ | — | ✅ | — | — |
| `/hr/payroll/payslips` | ✅ | ✅ | ✅ | — | — |
| `/hr/loans` | ✅ | read | ✅ | — | — |
| `/hr/terminations` | ✅ | read | — | — | — |
| `/hr/documents` | ✅ | ✅ | — | — | — |
| `/hr/assets` | ✅ | ✅ | — | — | ✅ |
| `/hr/performance` | ✅ | ✅ | — | — | — |
| `/hr/reports/*` | ✅ | ✅ | ✅ | — | — |
| `/hr/settings` | ✅ | — | — | — | — |

Implementation: add these to `ROUTE_REGISTRY` (`requiredRoles`) and mirror the fallback in `ROUTE_ACCESS`. Capability checks then refine within the page (buttons and endpoints).

### 13.6 Backend guards

```text
@UseGuards(SupabaseAuthGuard)            // authentication
hr.controller → this.hrAuth.assert(session, 'hr.payroll.post', { runId })
```

No endpoint trusts a role sent by the client. Every state transition re-checks capability **and** document state inside the transaction.

---

## 14. Reports

### 14.1 Report catalogue

| # | Report | Key filters | Output | Source |
| :--- | :--- | :--- | :--- | :--- |
| R-01 | **Payroll Register** | run, department, cost centre | table, CSV, PDF | `hr_payroll_lines` + components |
| R-02 | **Payslip** | employee, run | PDF (bilingual) | line + components + contract |
| R-03 | **Bank Transfer File** | run, bank | CSV/XLSX (account, IBAN, amount) | lines + employee bank |
| R-04 | **Payroll Summary by Department / Cost Centre** | period range | table + chart | lines + `cost_center_id` |
| R-05 | **Payroll Cost Trend** | 12 months | chart | runs |
| R-06 | **Statutory — Social Insurance** | period, share | table + export | `2223`/`2224` movements |
| R-07 | **Statutory — Income Tax** | period | table + export | `2225` movements |
| R-08 | **GL Reconciliation — Payroll Clearing** | period | debit/credit vs. liabilities, variance | `journal_lines` filtered by `hr_*` + account |
| R-09 | **Attendance Summary** | date range, department | table (present/absent/late/half) | `hr_attendance_days` |
| R-10 | **Lateness & Absence Detail** | date range, employee | table | `hr_attendance_days` |
| R-11 | **Overtime Report** | date range, department | table + cost | `hr_overtime_requests` |
| R-12 | **Leave Balances** | year, type, department | table | `hr_leave_balances` |
| R-13 | **Leave Usage** | date range | table | `hr_leave_requests` |
| R-14 | **Loan Aging & Outstanding** | status, employee | table | `hr_loans` + instalments |
| R-15 | **Advance Register** | period | table | loans type `ADVANCE` |
| R-16 | **Headcount** | as-of date, department, branch | KPI + table | `hr_employees` |
| R-17 | **Turnover & Attrition** | year | chart + table | terminations vs. headcount |
| R-18 | **End-of-Service Liability** | as-of date | table | `2227` balance + per-employee estimate |
| R-19 | **Employee Cost Statement** | employee, year | table | payroll + statutory |
| R-20 | **Contract Expiry** | window | table | contracts |
| R-21 | **Document Expiry** | window | table | documents |
| R-22 | **Asset Custody** | employee, status | table | `hr_employee_assets` |
| R-23 | **Expense vs. Payroll Overlap** | period | exception table | expenses with `5221` vs. posted runs |

### 14.2 Implementation pattern

Reports are **provider-backed**, not page-computed:

- Backend: `GET /hr/reports/<id>` with zod-validated filters, SQL aggregation in `hr/infrastructure/reports.repository.ts` (raw parameterised SQL file per ADR-004), keyset/limit paging.
- Frontend: register a provider implementing `IDataProvider` (`src/lib/reports/data-providers/types.ts`), so CSV export and column rules work unchanged.
- Heavy exports (payslips bulk, bank file) run server-side and stream; the browser does not page through the entire payroll.

### 14.3 Dashboards

`/hr` dashboard widgets:

| Widget | Calculation | Chart |
| :--- | :--- | :--- |
| Headcount | `COUNT(hr_employees) WHERE status='ACTIVE'` | KPI |
| New hires / exits (MTD) | contract start / termination date | KPI |
| Payroll cost (MTD) | posted run totals | KPI + trend line |
| Attendance today | present / absent / on leave | donut |
| Late minutes (month) | sum | bar |
| Pending approvals | leave + overtime + payroll runs | KPI list |
| Loan outstanding | sum of `hr_loans.outstanding` | KPI |
| Document expiries (30 days) | count | warning list |
| Payroll cost by department | posted run grouped by cost centre | horizontal bar |
| Social insurance & tax liability | `2223+2224+2225` balances | KPI |

All widgets reuse `Card`, `StatusBadge`, `Recharts`, and the `EmptyState` for "no payroll run yet".

---

## 15. Implementation Phases

Each phase is independently shippable, closes with the project's gates (`npm run lint`, backend `tsc`/build, unit tests, transaction test for any financial operation), and updates `docs/decisions/DECISIONS-LOG.md` for every behavioural decision.

### Phase 0 — Foundation & guardrails (≈ 1 sprint)

| Deliverable | Detail |
| :--- | :--- |
| Domain skeleton | `backend/src/modules/hr/{hr.module.ts, controllers, services, domain, infrastructure, dto}` + `MANIFEST.md` (owner, boundaries, owned tables, contracts) per ADR-008. |
| Auth scaffolding | `HrAuthService` (capability checks), `hr_role_grants` table + RLS. |
| Navigation scaffolding | `RouteCategory "hr"`, `SIDEBAR_SECTION_ORDER` entry, empty `/hr` route, `SYSTEM_MODULES.hr`, i18n `nav.section.hr`. |
| Settings | `hr_settings` (or `company_settings.hr` JSON) + `/hr/settings` read/write. |
| Gate | Lint/build green; sidebar renders; unknown HR route denied; capability tests. |

### Phase 1 — Organisation master data (≈ 1 sprint)

Departments (tree), positions, branch binding to `warehouses`, optional cost-centre mapping. Pages 2–3. No financial impact.

**Gate:** cycle-safe department hierarchy test; delete-guard (department in use); route access tests.

### Phase 2 — Employees, contracts, salary structure (≈ 2 sprints)

Employee register + 360 page, contracts with effective dating, components catalogue and assignments, document metadata, `expense_entries.employee_id` FK.

**Gate:** one-active-contract constraint test; effective-date resolution test; salary field stripping test (manager without `hr.salary.view` receives no amounts); audit entries on salary change.

### Phase 3 — Time, attendance, shifts, holidays (≈ 2 sprints)

Shift templates, roster, daily attendance grid, overtime workflow, holiday calendar. Attendance becomes the payroll input.

**Gate:** duplicate day prevention (`employee_id, work_date`); locked-period attendance is read-only; overtime approval state machine; bulk-entry transaction test.

### Phase 4 — Leave management (≈ 1.5 sprints)

Leave types, accrual rules, balances ledger, request workflow, integration to payable-days.

**Gate:** balance cannot go negative unless policy allows; overlap rejection; accrual idempotency (running the accrual job twice for the same month does not double-credit).

### Phase 5 — Payroll engine (≈ 3 sprints)

Periods, runs, calculation (proration, components, OT, unpaid leave, loan instalments, statutory), exceptions panel, adjustments, review/approve, payslip generation (no posting yet).

**Gate:** golden-file tests — a fixed dataset must produce exact expected amounts to 2 decimals; negative net blocks; missing bank detail flags; recalculation is deterministic (same inputs → same output); performance test on 1,000 employees.

### Phase 6 — Payroll accounting & chart additions (≈ 2 sprints)

`cost_center_id`/`project_id` on `journal_lines`; new accounts (`2222`–`2229`, `1232`, `5241`, `4912`); `hr_ledger_account_mappings`; accrual posting (P-01), reversal (P-07), loan disbursement (P-05), statutory settlement (P-03/P-04), EOS (P-06), cost-centre allocation.

**Gate (critical):** posted run produces a **balanced** entry; debit total = credit total = run gross + employer contributions; `source_type/source_id` uniqueness proven by an attempted double post; posting into a closed fiscal period is rejected with the existing Arabic message; reversal restores status and creates a mirror entry; full rollback test when accounting fails mid-transaction.

### Phase 7 — Payments, loans UI, termination, reports & dashboards (≈ 3 sprints)

Payment batches through treasury (P-02), loans/advances register and schedule, termination wizard and final settlement, all reports R-01…R-23, HR dashboard, document expiry alerts, asset custody.

**Gate:** payment cannot exceed net payable; partial payment supported and status reflects it; termination blocks subsequent runs; bank file totals equal paid totals; reconciliation report variance = 0 on a clean dataset.

### Phase 8 — Performance (optional) & self-service (future)

Review cycles behind a module flag; employee self-service (payslips, leave requests, balances) as a separate scoped release with its own permission set.

### Phase summary

| Phase | Weeks (indicative) | Financial impact | Depends on |
| :--- | ---: | :--- | :--- |
| 0 Foundation | 2 | none | — |
| 1 Organisation | 2 | none | 0 |
| 2 Employees & contracts | 4 | none | 1 |
| 3 Time & attendance | 4 | none | 2 |
| 4 Leave | 3 | none | 3 |
| 5 Payroll engine | 6 | calculation only | 2,3,4 |
| 6 Payroll accounting | 4 | **posting** | 5, accounting |
| 7 Payments, loans, reports | 6 | **settlement** | 6, treasury |
| 8 Performance / ESS | 3+ | none | 7 |

---

## 16. Risks & Edge Cases

### 16.1 Architectural risks

| # | Risk | Likelihood | Impact | Mitigation |
| :--- | :--- | :--- | :--- | :--- |
| R1 | **`journal_lines` has no cost centre** → payroll allocation un-reportable from the GL. | Certain | High | Phase 6 schema addition; do not ship payroll posting without it. |
| R2 | HR placed below treasury in the dependency ladder → upward imports. | Medium | High | Declare HR as **L13**; enforce with the existing `arch-dep-scan` and ESLint boundaries. |
| R3 | Payroll logic leaks into SQL "for speed". | Medium | High | Code review gate: no `INSERT INTO journal_*` outside accounting repository; ESLint rule already forbids raw SQL outside `infrastructure/`. |
| R4 | Duplicate accounting: payroll run **and** a salaries expense entry. | High (habitual) | High | Reconciliation report R-23; block `5221` manual expense lines for periods with a posted run (validation, not DB trigger); documented policy. |
| R5 | Salary data leaked through a generic endpoint. | Medium | Critical | Field stripping + dedicated endpoints + audit; test with a manager account. |
| R6 | Adding an `hr` role to `app_role` breaks route guards / plans. | Medium | Medium | Do not add a role in v1; use capabilities (§13.1). |

### 16.2 Business / calculation edge cases

| # | Edge case | Expected behaviour |
| :--- | :--- | :--- |
| E1 | Employee hired mid-month | Prorate by payable days (policy: calendar or working days); the basis is stored on the run for auditability. |
| E2 | Termination mid-month | Final run prorates salary, encashes remaining leave, recovers loans, settles EOS, returns assets. |
| E3 | Unpaid leave spanning two periods | Split by day across runs; each run consumes only its own days. |
| E4 | Retroactive salary change | Creates an arrears component in the next run; history is never rewritten. |
| E5 | Loan instalment > remaining balance | Cap at balance and close the loan in the same run. |
| E6 | Loan instalment > net pay | Block the run line (exception) or defer per policy; never produce negative net. |
| E7 | Employee has no bank details | Exception; can still be paid in cash batch. |
| E8 | Two runs for the same period | Unique constraint on `(period_id)` for non-cancelled runs. |
| E9 | Posting after fiscal period closed | Rejected by `assertPeriodOpen` with the existing message; user must reopen or change date. |
| E10 | Reversal after partial payment | Blocked; requires a recovery step and a documented adjustment. |
| E11 | Currency change mid-year | Runs store a currency snapshot; reports never mix currencies silently. |
| E12 | Rounding drift across 1,000 employees | Round per line to 2 decimals; totals are the sum of rounded lines; the journal uses those totals (never re-rounded aggregates). |
| E13 | Duplicate attendance import | Upsert on `(employee_id, work_date)` with a source flag; import is idempotent by file hash. |
| E14 | Leave overlap with holiday | Holiday days are not deducted from balance. |
| E15 | Overnight shift crossing midnight | `cross_midnight` flag; worked minutes computed from absolute timestamps. |
| E16 | Employee linked to a deactivated user | Payroll continues; login blocked; termination flow warns. |
| E17 | Backdated run into a locked HR period | HR period status blocks recalculation; attendance for locked periods is read-only. |
| E18 | Employer contribution changes by law | Rates live in component data with `effective_from`; no code change. |
| E19 | Employee rehired | New contract, same employee record; history preserved; new employee code optional. |
| E20 | Zero-amount run (all unpaid leave) | Run can post only if total > 0; otherwise `CANCELLED` with reason. |

### 16.3 Data migration risks

- Existing `expense_entries.employee_id` values are free UUIDs with **no referential guarantee**. Adding the FK requires a pre-check: rows whose `employee_id` does not exist in `hr_employees` must either be nulled (documented) or mapped. Do this in Phase 2 with a report, never blindly.
- Legacy salary expenses already posted to `5221` must not be "re-posted" by payroll. Run R-23 before the first live payroll to quantify overlap.

---

## 17. Recommended Development Order

The order below is chosen so that **each step is independently useful and each financial step has its data prerequisites already in place**.

```text
1. Foundation (Phase 0)
      └─ domain skeleton, capabilities, nav, settings
2. Organisation (Phase 1)
      └─ departments → positions → branch/cost-centre mapping
3. Employees & contracts (Phase 2)
      └─ employee 360, contract versions, salary structure, expense FK
4. Time & attendance (Phase 3)
      └─ shifts → roster → daily attendance → overtime → holidays
5. Leave (Phase 4)
      └─ types → accrual → balances → requests → payable days
6. Payroll engine (Phase 5)  ← no posting yet
      └─ periods → runs → calculation → exceptions → approve → payslips
7. Accounting foundation (Phase 6a)
      └─ chart additions (2222…2229, 1232, 5241, 4912)
      └─ journal_lines.cost_center_id / project_id
      └─ hr_ledger_account_mappings
8. Payroll posting (Phase 6b)  ← first money movement
      └─ P-01 accrual → P-07 reversal → P-05 loans → P-03/P-04 statutory → P-06 EOS
9. Payments & treasury (Phase 7a)
      └─ P-02 settlement batches → bank file → partial payments
10. Loans, termination, assets (Phase 7b)
      └─ loan lifecycle → final settlement → custody clearance
11. Reports & dashboards (Phase 7c)
      └─ R-01…R-23 → reconciliation gate
12. Performance & ESS (Phase 8, optional)
```

### Why this order

1. **Data before money.** Payroll cannot be correct without contracts, attendance and leave; posting cannot be correct without accounts and cost centres.
2. **Engine before posting.** Calculation is reversible and testable in isolation (golden files); posting is not. Separating Phase 5 from Phase 6 lets the business validate amounts before any ledger is touched.
3. **Chart before posting.** Adding accounts after the first posting would require re-mapping historical entries — the most expensive kind of migration.
4. **Accrual before payment.** The liability must exist before settlement, otherwise reconciliation is impossible.
5. **Reconciliation before go-live.** R-23 and R-08 are the acceptance gate; they prove payroll did not double-count salaries already booked as expenses.

### Definition of done (module level)

- [ ] All HR routes registered in `ROUTE_REGISTRY` + `ROUTE_ACCESS`; sidebar/omnisearch/command palette show them correctly per role.
- [ ] All HR screens composed exclusively from shared components; no bespoke table/dialog/colour.
- [ ] All copy in AR/EN via `t()`; every screen verified in RTL and LTR, desktop and mobile.
- [ ] All payroll journal entries created through `AccountingService`; zero raw journal writes.
- [ ] Every state transition audited; every financial transition has a transaction test (success + partial failure rollback + idempotent retry).
- [ ] Salary confidentiality verified with a manager account lacking `hr.salary.view`.
- [ ] Reconciliation report variance = 0 on the acceptance dataset.
- [ ] `npm run lint` and backend build green; `DECISIONS-LOG.md` updated.

---

## Appendix A — Backend module blueprint (HR)

```text
backend/src/modules/hr/
├── hr.module.ts
├── controllers/
│   ├── employees.controller.ts
│   ├── organisation.controller.ts
│   ├── attendance.controller.ts
│   ├── leave.controller.ts
│   ├── payroll.controller.ts
│   ├── loans.controller.ts
│   ├── termination.controller.ts
│   ├── documents.controller.ts
│   └── hr-reports.controller.ts
├── services/
│   ├── employees.service.ts
│   ├── contracts.service.ts
│   ├── attendance.service.ts
│   ├── leave.service.ts
│   ├── payroll-calculation.service.ts
│   ├── payroll-posting.service.ts     # calls AccountingService
│   ├── loans.service.ts
│   ├── termination.service.ts
│   └── hr-auth.service.ts             # capability checks
├── domain/
│   ├── payroll.rules.ts               # proration, gross/net, statutory
│   ├── attendance.rules.ts
│   ├── leave.rules.ts
│   └── loan.rules.ts
├── infrastructure/
│   ├── employees.repository.ts
│   ├── attendance.repository.ts
│   ├── payroll.repository.ts
│   ├── loans.repository.ts
│   └── hr-reports.repository.ts
└── dto/
    ├── employee.dto.ts
    ├── payroll.dto.ts
    └── …
```

Module wiring mirrors `ExpensesModule`: `imports: [IdentityModule, AccountingModule, TreasuryModule]`, providers exported for reports.

## Appendix B — Frontend blueprint

```text
src/lib/hr/
├── types.ts                 # DTO contracts mirroring backend
├── query-keys.ts            # hrKeys.*
├── formatting.ts            # payroll-specific labels (status → tone)
└── api.ts                   # thin wrapper over nestApi.hr.*

src/hooks/
├── use-hr-employees.ts
├── use-hr-attendance.ts
├── use-hr-leaves.ts
├── use-hr-payroll.ts
└── use-hr-loans.ts

src/components/hr/
├── employee-card.tsx
├── payroll-run-summary.tsx
├── payroll-exceptions-panel.tsx
├── payslip-print.tsx        # UnifiedDocumentData adapter
└── attendance-grid.tsx

src/routes/_app.hr*.tsx      # pages (data + copy only)
```

## Appendix C — Decision log entries this plan will require

| Decision | Rationale |
| :--- | :--- |
| HR domain = L13 (above treasury) | It calls accounting and treasury; nothing calls it upward. |
| Reuse `expense_cost_centers` instead of new HR cost centres | One dimension for the whole ERP; avoids split reporting. |
| Add `cost_center_id` to `journal_lines` | Only way to report payroll allocation from the GL. |
| Do not add an `hr` app_role | Avoid global role-model churn; use capabilities. |
| New payable accounts `2222`–`2229`, receivable `1232`, expense `5241` | Payroll liabilities must be reconcilable per nature. |
| Payroll is not an expense document | Prevents double counting; both produce journal entries. |
| Employees ≠ users | Many employees never log in; identity is not HR. |

---

*End of document.*
