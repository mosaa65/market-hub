import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
  BACKUP_ENGINE_VERSION,
  BACKUP_SCHEMA_VERSION,
  SERVER_KEY_VERSION,
  decryptBackupPackage,
  decryptSecretText,
  encryptBackupPackage,
  encryptSecretText,
  signOAuthState,
  verifyOAuthState,
} from "../services/google-drive-crypto";
import { evaluateDriveSchedule } from "../services/google-drive-schedule";
import {
  computeTableTopologicalOrder,
  sortSelfReferentialRows,
} from "../services/database-snapshot.service";

process.env.GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY = "unit-test-gdrive-master-secret-key-2026";

describe("google-drive-crypto", () => {
  it("encrypts and decrypts OAuth refresh tokens with AES-256-GCM", () => {
    const token = "1//0g_test_refresh_token_secret_value_xyz";
    const encrypted = encryptSecretText(token);
    assert.ok(encrypted.startsWith("v1:"));
    assert.notEqual(encrypted, token);
    assert.equal(decryptSecretText(encrypted), token);
  });

  it("signs and verifies OAuth CSRF state and rejects tampered/expired tokens", () => {
    const state = signOAuthState({
      userId: "00000000-0000-0000-0000-000000000001",
      origin: "https://erp.example.com",
      nonce: "abc123",
      exp: Date.now() + 60_000,
    });
    const decoded = verifyOAuthState(state);
    assert.equal(decoded.userId, "00000000-0000-0000-0000-000000000001");
    assert.equal(decoded.origin, "https://erp.example.com");

    assert.throws(() => verifyOAuthState(`${state}tampered`), /CSRF|غير صالح|توقيع/);

    const expired = signOAuthState({
      userId: "00000000-0000-0000-0000-000000000001",
      origin: "https://erp.example.com",
      nonce: "abc123",
      exp: Date.now() - 1000,
    });
    assert.throws(() => verifyOAuthState(expired), /انتهت صلاحية/);
  });

  it("round-trips a full .vortexbak package and calculates category stats", () => {
    const pkg = encryptBackupPackage({
      metadata: {
        backup_id: "gdrive_bak_test_1",
        tenant_id: "default",
        schema_version: BACKUP_SCHEMA_VERSION,
        engine_version: BACKUP_ENGINE_VERSION,
        key_version: SERVER_KEY_VERSION,
        created_at: "2026-12-11T00:00:00.000Z",
        backup_type: "google_drive_manual",
        storage_type: "google_drive",
        file_size_bytes: 0,
        auth_tag: "",
        checksum_sha256: "",
        status: "success",
        tables_summary: { customers: 2, products: 1, sales_invoices: 1 },
        server_dynamic: true,
      },
      tables: {
        customers: [
          { id: "c1", name: "عميل 1" },
          { id: "c2", name: "عميل 2" },
        ],
        products: [{ id: "p1", name: "دقيق" }],
        sales_invoices: [{ id: "inv1", customer_id: "c1", total: 100 }],
      },
    });

    assert.ok(pkg.fileName.endsWith(".vortexbak"));
    const inspected = decryptBackupPackage(pkg.fileContent);
    assert.equal(inspected.header.backup_id, "gdrive_bak_test_1");
    assert.equal(inspected.categoryStats.financeAndLedgers, 2);
    assert.equal(inspected.categoryStats.productsAndStock, 1);
    assert.equal(inspected.categoryStats.salesAndPurchases, 1);
    assert.equal(inspected.categoryStats.totalRecords, 4);
    assert.equal(inspected.categoryStats.totalTables, 3);
  });
});

describe("google-drive-schedule", () => {
  it("computes twice_daily due slots and nextRunAt in Asia/Aden (+03:00)", () => {
    // 2026-12-11 13:30 Asia/Aden == 2026-12-11T10:30:00Z
    const now = new Date("2026-12-11T10:30:00.000Z");
    const res = evaluateDriveSchedule(now, {
      frequency: "twice_daily",
      executionTime: "01:00",
      timezone: "Asia/Aden",
      weeklyDay: 0,
    });
    assert.equal(res.mostRecentDueSlot?.slotId, "2026-12-11T13:00");
    // Next slot should be 2026-12-12 01:00 Asia/Aden = 2026-12-11T22:00:00Z
    assert.equal(res.nextRunAt.toISOString(), "2026-12-11T22:00:00.000Z");
  });

  it("computes weekly due slots on the configured weekday", () => {
    // 2026-12-11 is Friday (weekday = 5). Configure Friday 09:00 UTC, test at 10:00 UTC.
    const now = new Date("2026-12-11T10:00:00.000Z");
    const res = evaluateDriveSchedule(now, {
      frequency: "weekly",
      executionTime: "09:00",
      timezone: "UTC",
      weeklyDay: 5,
    });
    assert.equal(res.mostRecentDueSlot?.slotId, "2026-12-11T09:00");
    assert.equal(res.nextRunAt.toISOString(), "2026-12-18T09:00:00.000Z");
  });
});

describe("database-snapshot topological ordering", () => {
  it("orders parent tables before child tables for insert and reverse for delete", () => {
    const { insertOrder, deleteOrder } = computeTableTopologicalOrder(
      ["sales_invoice_items", "sales_invoices", "customers", "products"],
      [
        { childTable: "sales_invoices", parentTable: "customers" },
        { childTable: "sales_invoice_items", parentTable: "sales_invoices" },
        { childTable: "sales_invoice_items", parentTable: "products" },
      ],
    );

    assert.ok(insertOrder.indexOf("customers") < insertOrder.indexOf("sales_invoices"));
    assert.ok(insertOrder.indexOf("sales_invoices") < insertOrder.indexOf("sales_invoice_items"));
    assert.ok(insertOrder.indexOf("products") < insertOrder.indexOf("sales_invoice_items"));
    assert.deepEqual(deleteOrder, [...insertOrder].reverse());
  });

  it("sorts self-referential rows parent-first", () => {
    const rows = [
      { id: "child-2", parent_id: "child-1" },
      { id: "child-1", parent_id: "root" },
      { id: "root", parent_id: null },
    ];
    const sorted = sortSelfReferentialRows(
      rows,
      ["id"],
      [
        {
          childTable: "categories",
          parentTable: "categories",
          childColumns: ["parent_id"],
          parentColumns: ["id"],
        },
      ],
    );
    assert.deepEqual(
      sorted.map((r) => r.id),
      ["root", "child-1", "child-2"],
    );
  });
});
