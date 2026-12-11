import { Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { PgService } from "../../../core/database/pg.service";

export interface TableColumnMeta {
  name: string;
  dataType: string;
  udtName: string;
  isGenerated: boolean;
}

export interface ForeignKeyEdge {
  childTable: string;
  parentTable: string;
  childColumns: string[];
  parentColumns: string[];
}

export interface SnapshotExportResult {
  exportedAt: string;
  tableCount: number;
  totalRows: number;
  schemaFingerprint: string;
  tables: Record<string, Record<string, unknown>[]>;
  tablesSummary: Record<string, number>;
}

export interface SnapshotRestoreResult {
  restoredTables: number;
  restoredRows: number;
  skippedTables: string[];
  usedReplicaRole: boolean;
}

const VALID_IDENT = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

/** Tables excluded from export/restore so OAuth credentials & audit trail remain intact. */
const EXCLUDED_BACKUP_TABLES = new Set<string>([
  "google_drive_backup_configs",
  "google_drive_oauth_app_settings",
  "backup_logs",
]);

function quoteIdent(name: string): string {
  if (!VALID_IDENT.test(name)) {
    throw new Error(`Unsafe SQL identifier rejected: ${name}`);
  }
  return `"${name}"`;
}

/**
 * Pure Kahn's topological sort over public tables using FK edges (child -> parent).
 * Returns `insertOrder` (parents first, children last) and `deleteOrder` (children first).
 */
export function computeTableTopologicalOrder(
  tableNames: string[],
  fkEdges: Array<{ childTable: string; parentTable: string }>,
): { insertOrder: string[]; deleteOrder: string[] } {
  const uniqueTables = Array.from(new Set(tableNames)).sort();
  const tableSet = new Set(uniqueTables);

  // parent -> children adjacency list, indegree = number of parents a child depends on
  const childrenMap = new Map<string, Set<string>>();
  const indegree = new Map<string, number>();

  for (const t of uniqueTables) {
    childrenMap.set(t, new Set());
    indegree.set(t, 0);
  }

  for (const edge of fkEdges) {
    if (
      edge.childTable === edge.parentTable ||
      !tableSet.has(edge.childTable) ||
      !tableSet.has(edge.parentTable)
    ) {
      continue;
    }
    const children = childrenMap.get(edge.parentTable)!;
    if (!children.has(edge.childTable)) {
      children.add(edge.childTable);
      indegree.set(edge.childTable, (indegree.get(edge.childTable) ?? 0) + 1);
    }
  }

  const queue: string[] = [];
  for (const t of uniqueTables) {
    if ((indegree.get(t) ?? 0) === 0) queue.push(t);
  }
  queue.sort();

  const insertOrder: string[] = [];
  while (queue.length > 0) {
    const current = queue.shift()!;
    insertOrder.push(current);
    for (const child of childrenMap.get(current) ?? []) {
      const next = (indegree.get(child) ?? 0) - 1;
      indegree.set(child, next);
      if (next === 0) {
        queue.push(child);
        queue.sort();
      }
    }
  }

  // Break any remaining cycles deterministically
  if (insertOrder.length < uniqueTables.length) {
    const placed = new Set(insertOrder);
    for (const t of uniqueTables) {
      if (!placed.has(t)) insertOrder.push(t);
    }
  }

  return {
    insertOrder,
    deleteOrder: [...insertOrder].reverse(),
  };
}

/**
 * Sort rows within a table having self-referential FKs so parents appear before children.
 */
export function sortSelfReferentialRows(
  rows: Record<string, unknown>[],
  pkColumns: string[],
  selfFkEdges: ForeignKeyEdge[],
): Record<string, unknown>[] {
  if (rows.length <= 1 || pkColumns.length !== 1 || selfFkEdges.length === 0) {
    return rows;
  }
  const pkCol = pkColumns[0];
  const fkCols = selfFkEdges.flatMap((e) => e.childColumns);
  const byPk = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    const key = row[pkCol];
    if (key !== null && key !== undefined) {
      byPk.set(String(key), row);
    }
  }

  const visited = new Set<Record<string, unknown>>();
  const visiting = new Set<Record<string, unknown>>();
  const ordered: Record<string, unknown>[] = [];

  const visit = (row: Record<string, unknown>) => {
    if (visited.has(row) || visiting.has(row)) return;
    visiting.add(row);
    for (const fkCol of fkCols) {
      const parentVal = row[fkCol];
      if (parentVal !== null && parentVal !== undefined) {
        const parentRow = byPk.get(String(parentVal));
        if (parentRow && parentRow !== row) {
          visit(parentRow);
        }
      }
    }
    visiting.delete(row);
    visited.add(row);
    ordered.push(row);
  };

  for (const row of rows) {
    visit(row);
  }
  return ordered;
}

function serializeCellValue(val: unknown, col: TableColumnMeta): unknown {
  if (val === undefined || val === null) return null;
  if (
    col.dataType === "json" ||
    col.dataType === "jsonb" ||
    col.udtName === "jsonb" ||
    col.udtName === "json"
  ) {
    return typeof val === "string" ? val : JSON.stringify(val);
  }
  if (val instanceof Date) {
    return val.toISOString();
  }
  return val;
}

@Injectable()
export class DatabaseSnapshotService {
  constructor(private readonly pg: PgService) {}

  async exportAllPublicTables(): Promise<SnapshotExportResult> {
    const client = await this.pg.connect();
    try {
      await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");

      const { rows: tableRows } = await client.query<{ table_name: string }>(
        `SELECT table_name
           FROM information_schema.tables
          WHERE table_schema = 'public'
            AND table_type = 'BASE TABLE'
          ORDER BY table_name ASC`,
      );

      const tables: Record<string, Record<string, unknown>[]> = {};
      const tablesSummary: Record<string, number> = {};
      let totalRows = 0;

      for (const { table_name: tableName } of tableRows) {
        if (EXCLUDED_BACKUP_TABLES.has(tableName) || !VALID_IDENT.test(tableName)) {
          continue;
        }
        const res = await client.query<Record<string, unknown>>(
          `SELECT * FROM "public".${quoteIdent(tableName)}`,
        );
        tables[tableName] = res.rows;
        tablesSummary[tableName] = res.rows.length;
        totalRows += res.rows.length;
      }

      await client.query("COMMIT");

      const fingerprint = createHash("sha256")
        .update(Object.keys(tables).sort().join(","))
        .digest("hex");

      return {
        exportedAt: new Date().toISOString(),
        tableCount: Object.keys(tables).length,
        totalRows,
        schemaFingerprint: fingerprint,
        tables,
        tablesSummary,
      };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async restoreSnapshot(snapshotTables: Record<string, unknown[]>): Promise<SnapshotRestoreResult> {
    const client = await this.pg.connect();
    try {
      await client.query("BEGIN");

      // Attempt replica replication role so immutable-row triggers don't block restore;
      // if non-superuser (e.g. managed cloud Postgres), fall back cleanly to TRUNCATE CASCADE.
      let usedReplicaRole = false;
      await client.query("SAVEPOINT sp_replica_role");
      try {
        await client.query("SET LOCAL session_replication_role = 'replica'");
        usedReplicaRole = true;
        await client.query("RELEASE SAVEPOINT sp_replica_role");
      } catch {
        await client.query("ROLLBACK TO SAVEPOINT sp_replica_role");
        await client.query("RELEASE SAVEPOINT sp_replica_role");
      }

      // 1) Inspect live public tables and columns
      const { rows: liveTableRows } = await client.query<{ table_name: string }>(
        `SELECT table_name
           FROM information_schema.tables
          WHERE table_schema = 'public'
            AND table_type = 'BASE TABLE'`,
      );
      const liveTableSet = new Set(
        liveTableRows
          .map((r) => r.table_name)
          .filter((name) => !EXCLUDED_BACKUP_TABLES.has(name) && VALID_IDENT.test(name)),
      );

      const { rows: colRows } = await client.query<{
        table_name: string;
        column_name: string;
        data_type: string;
        udt_name: string;
        is_generated: string;
      }>(
        `SELECT table_name, column_name, data_type, udt_name, is_generated
           FROM information_schema.columns
          WHERE table_schema = 'public'
          ORDER BY table_name, ordinal_position`,
      );

      const columnsByTable = new Map<string, TableColumnMeta[]>();
      for (const c of colRows) {
        if (!liveTableSet.has(c.table_name)) continue;
        const list = columnsByTable.get(c.table_name) ?? [];
        list.push({
          name: c.column_name,
          dataType: c.data_type,
          udtName: c.udt_name,
          isGenerated: c.is_generated === "ALWAYS",
        });
        columnsByTable.set(c.table_name, list);
      }

      // 2) Inspect primary keys & foreign key dependencies
      const { rows: pkRows } = await client.query<{ table_name: string; column_name: string }>(
        `SELECT tc.table_name, kcu.column_name
           FROM information_schema.table_constraints tc
           JOIN information_schema.key_column_usage kcu
             ON tc.constraint_name = kcu.constraint_name
            AND tc.table_schema = kcu.table_schema
          WHERE tc.table_schema = 'public'
            AND tc.constraint_type = 'PRIMARY KEY'
          ORDER BY tc.table_name, kcu.ordinal_position`,
      );
      const pkByTable = new Map<string, string[]>();
      for (const r of pkRows) {
        const arr = pkByTable.get(r.table_name) ?? [];
        arr.push(r.column_name);
        pkByTable.set(r.table_name, arr);
      }

      const { rows: fkRows } = await client.query<{
        child_table: string;
        parent_table: string;
        child_col: string;
        parent_col: string;
      }>(
        `SELECT
            cl.relname AS child_table,
            pcl.relname AS parent_table,
            att.attname AS child_col,
            patt.attname AS parent_col
          FROM pg_constraint con
          JOIN pg_class cl ON cl.oid = con.conrelid
          JOIN pg_namespace ns ON ns.oid = cl.relnamespace
          JOIN pg_class pcl ON pcl.oid = con.confrelid
          JOIN pg_namespace pns ON pns.oid = pcl.relnamespace
          JOIN LATERAL unnest(con.conkey, con.confkey) WITH ORDINALITY AS cols(c_attnum, p_attnum, ord) ON true
          JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = cols.c_attnum
          JOIN pg_attribute patt ON patt.attrelid = con.confrelid AND patt.attnum = cols.p_attnum
         WHERE con.contype = 'f'
           AND ns.nspname = 'public'
           AND pns.nspname = 'public'`,
      );

      const fkEdges: ForeignKeyEdge[] = fkRows.map((r) => ({
        childTable: r.child_table,
        parentTable: r.parent_table,
        childColumns: [r.child_col],
        parentColumns: [r.parent_col],
      }));

      const targetTables: string[] = [];
      const skippedTables: string[] = [];
      for (const name of Object.keys(snapshotTables)) {
        if (EXCLUDED_BACKUP_TABLES.has(name)) continue;
        if (liveTableSet.has(name) && Array.isArray(snapshotTables[name])) {
          targetTables.push(name);
        } else {
          skippedTables.push(name);
        }
      }

      const { insertOrder, deleteOrder } = computeTableTopologicalOrder(targetTables, fkEdges);

      // 3) Clear target tables cleanly
      if (usedReplicaRole) {
        for (const tableName of deleteOrder) {
          await client.query(`DELETE FROM "public".${quoteIdent(tableName)}`);
        }
      } else if (deleteOrder.length > 0) {
        // TRUNCATE does not trigger BEFORE DELETE row triggers (like journal_entries_no_delete)
        const quoted = deleteOrder.map((t) => `"public".${quoteIdent(t)}`).join(", ");
        await client.query(`TRUNCATE TABLE ${quoted} RESTART IDENTITY CASCADE`);
      }

      // 4) Insert rows in parent-first topological order
      let restoredRows = 0;
      let restoredTables = 0;

      for (const tableName of insertOrder) {
        const rawRows = snapshotTables[tableName];
        if (!Array.isArray(rawRows) || rawRows.length === 0) {
          restoredTables += 1;
          continue;
        }

        const liveCols = (columnsByTable.get(tableName) ?? []).filter((c) => !c.isGenerated);
        const liveColMap = new Map(liveCols.map((c) => [c.name, c]));

        // Determine intersecting columns present in snapshot rows
        const sampleRow = rawRows[0] as Record<string, unknown>;
        const insertCols = Object.keys(sampleRow)
          .filter((colName) => liveColMap.has(colName) && VALID_IDENT.test(colName))
          .map((colName) => liveColMap.get(colName)!);

        if (insertCols.length === 0) {
          restoredTables += 1;
          continue;
        }

        const selfEdges = fkEdges.filter(
          (e) => e.childTable === tableName && e.parentTable === tableName,
        );
        const orderedRows = sortSelfReferentialRows(
          rawRows as Record<string, unknown>[],
          pkByTable.get(tableName) ?? [],
          selfEdges,
        );

        await this.insertRowsInBatches(client, tableName, insertCols, orderedRows);
        await this.syncTableSequences(client, tableName, insertCols);

        restoredTables += 1;
        restoredRows += orderedRows.length;
      }

      await client.query("COMMIT");

      return {
        restoredTables,
        restoredRows,
        skippedTables,
        usedReplicaRole,
      };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  private async insertRowsInBatches(
    client: PoolClient,
    tableName: string,
    cols: TableColumnMeta[],
    rows: Record<string, unknown>[],
  ): Promise<void> {
    const colListSql = cols.map((c) => quoteIdent(c.name)).join(", ");
    // Keep batch parameter count comfortably under PostgreSQL's 65535 parameter limit
    const maxRowsPerBatch = Math.max(
      1,
      Math.min(200, Math.floor(30_000 / Math.max(1, cols.length))),
    );

    for (let offset = 0; offset < rows.length; offset += maxRowsPerBatch) {
      const batch = rows.slice(offset, offset + maxRowsPerBatch);
      const values: unknown[] = [];
      const rowPlaceholders: string[] = [];

      let paramIndex = 1;
      for (const row of batch) {
        const placeholders: string[] = [];
        for (const col of cols) {
          values.push(serializeCellValue(row[col.name], col));
          placeholders.push(`$${paramIndex++}`);
        }
        rowPlaceholders.push(`(${placeholders.join(", ")})`);
      }

      const sql = `INSERT INTO "public".${quoteIdent(tableName)} (${colListSql}) VALUES ${rowPlaceholders.join(", ")}`;
      await client.query(sql, values);
    }
  }

  private async syncTableSequences(
    client: PoolClient,
    tableName: string,
    cols: TableColumnMeta[],
  ): Promise<void> {
    for (const col of cols) {
      if (!["integer", "bigint", "smallint"].includes(col.dataType)) continue;
      const { rows } = await client.query<{ seq: string | null }>(
        `SELECT pg_get_serial_sequence($1, $2) AS seq`,
        [`public.${tableName}`, col.name],
      );
      const seqName = rows[0]?.seq;
      if (seqName) {
        await client.query(
          `SELECT setval($1::regclass, COALESCE((SELECT MAX(${quoteIdent(col.name)}) FROM "public".${quoteIdent(tableName)}), 1), true)`,
          [seqName],
        );
      }
    }
  }
}
