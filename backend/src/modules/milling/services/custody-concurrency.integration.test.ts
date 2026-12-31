import assert from "node:assert/strict";
import test from "node:test";
import { Pool } from "pg";
import { CustodyRepository } from "../infrastructure/custody.repository";
// Never run this scratch-schema fixture on an owner database.
const url = process.env.MILLING_TEST_DATABASE_URL;
const safeFixture =
  url &&
  (() => {
    const parsed = new URL(url);
    return (
      ["localhost", "127.0.0.1"].includes(parsed.hostname) &&
      parsed.pathname === "/milling_integrity_test"
    );
  })();
const U = "11111111-1111-4111-8111-111111111111";
const W = "22222222-2222-4222-8222-222222222222";
const P = "33333333-3333-4333-8333-333333333333";
test(
  "concurrent custody withdrawals see committed balance, including an empty ledger",
  { skip: !safeFixture },
  async () => {
    const pool = new Pool({ connectionString: url, max: 3 });
    const repo = new CustodyRepository();
    try {
      await pool.query(`DO $$ BEGIN CREATE TYPE public.custody_entry_type AS ENUM ('INTAKE','MILLING','DELIVERY','ADJUSTMENT','OPENING'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
      CREATE TABLE IF NOT EXISTS public.custody_ledger (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), customer_id uuid, warehouse_id uuid, item_id uuid,
        entry_type public.custody_entry_type, doc_number text, bags_in numeric DEFAULT 0, bags_out numeric DEFAULT 0,
        kg_in numeric DEFAULT 0, kg_out numeric DEFAULT 0, notes text, created_by uuid, milling_document_id uuid,
        created_at timestamptz DEFAULT now(), revision_count int, last_edited_at timestamptz, last_edited_by uuid,
        last_edit_reason text, updated_at timestamptz); TRUNCATE public.custody_ledger;`);
      for (const initialKg of [100, 0]) {
        await pool.query("TRUNCATE public.custody_ledger");
        if (initialKg)
          await pool.query(
            "INSERT INTO public.custody_ledger(customer_id,warehouse_id,item_id,kg_in) VALUES($1,$2,$3,$4)",
            [U, W, P, initialKg],
          );
        const a = await pool.connect(),
          b = await pool.connect();
        let pending: Promise<{ kg: number; bags: number }> | undefined;
        try {
          await a.query("BEGIN");
          await b.query("BEGIN");
          assert.equal((await repo.lockCustodyBalance(a, U, W, P)).kg, initialKg);
          const pid = (await b.query("SELECT pg_backend_pid() AS id")).rows[0].id;
          pending = repo.lockCustodyBalance(b, U, W, P);
          let waiting = false;
          const deadline = Date.now() + 3000;
          while (!waiting && Date.now() < deadline) {
            const state = await pool.query("SELECT wait_event FROM pg_stat_activity WHERE pid=$1", [
              pid,
            ]);
            waiting = state.rows[0]?.wait_event === "advisory";
            if (!waiting) await new Promise((resolve) => setTimeout(resolve, 10));
          }
          assert.equal(
            waiting,
            true,
            "competing custody operation must wait even without ledger rows",
          );
          await repo.insertCustodyMovement(a, {
            customerId: U,
            warehouseId: W,
            itemId: P,
            movementType: initialKg ? "DELIVERY" : "INTAKE",
            bags: 0,
            kg: initialKg ? 80 : 100,
            referenceNumber: "fixture-1",
            notes: null,
            createdBy: U,
          });
          await a.query("COMMIT");
          assert.equal((await pending).kg, initialKg ? 20 : 100);
          await b.query("ROLLBACK");
        } finally {
          await a.query("ROLLBACK");
          await b.query("ROLLBACK");
          await pending?.catch(() => undefined);
          a.release();
          b.release();
        }
      }
    } finally {
      await pool.end();
    }
  },
);
