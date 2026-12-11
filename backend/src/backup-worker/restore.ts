import { createDecipheriv, createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, readdir, rm, stat } from "node:fs/promises";
import * as path from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";

const PACKAGE_MAGIC = Buffer.from("VTXDBAK1");

interface RestoreManifest {
  backup_id: string;
  file_name: string;
  package_sha256: string;
  scope: string;
  created_at: string;
  encryption: { algorithm: string; key_env: string; version: number };
}

function parseArgs(argv: string[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (let index = 0; index < argv.length; index += 1) {
    if (!argv[index].startsWith("--")) continue;
    const name = argv[index].slice(2);
    const next = argv[index + 1];
    if (!next || next.startsWith("--")) {
      result[name] = "true";
    } else {
      result[name] = next;
      index += 1;
    }
  }
  return result;
}

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function postgresEnv(connectionString: string): NodeJS.ProcessEnv {
  const parsed = new URL(connectionString);
  if (!/^postgres(ql)?:$/.test(parsed.protocol)) {
    throw new Error("PostgreSQL restore URL must use postgres or postgresql protocol");
  }
  return {
    ...process.env,
    PGHOST: parsed.hostname,
    PGPORT: parsed.port || "5432",
    PGUSER: decodeURIComponent(parsed.username),
    PGPASSWORD: decodeURIComponent(parsed.password),
    PGDATABASE: decodeURIComponent(parsed.pathname.replace(/^\//, "")),
  };
}

async function runCommand(
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) resolve(Buffer.concat(stdout).toString("utf8"));
      else
        reject(new Error(`${command} exited ${code}: ${Buffer.concat(stderr).toString("utf8")}`));
    });
  });
}

async function sha256File(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

export async function decryptPackage(
  packagePath: string,
  key: Buffer,
  outputPath: string,
): Promise<void> {
  const packet = await readFile(packagePath);
  if (packet.length < 36) throw new Error("Backup package is too short");
  if (!packet.subarray(0, 8).equals(PACKAGE_MAGIC))
    throw new Error("Backup package magic is invalid");

  const iv = packet.subarray(8, 20);
  const authTag = packet.subarray(20, 36);
  const ciphertext = packet.subarray(36);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);

  await pipeline(
    Readable.from([ciphertext]),
    decipher,
    createWriteStream(outputPath, { flags: "wx" }),
  );
}

async function allFiles(root: string): Promise<string[]> {
  const result: string[] = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) result.push(...(await allFiles(full)));
    else result.push(full);
  }
  return result;
}

function encodePath(value: string): string {
  return value
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

async function uploadStorageDirectory(
  sourceRoot: string,
  supabaseUrl: string,
  secretKey: string,
  bucket: string,
): Promise<number> {
  let uploaded = 0;
  for (const filePath of await allFiles(sourceRoot)) {
    if (path.basename(filePath) === "objects-manifest.json") continue;
    const relative = path.relative(sourceRoot, filePath).split(path.sep).join("/");
    const firstSlash = relative.indexOf("/");
    if (firstSlash <= 0) continue;
    const sourceBucket = relative.slice(0, firstSlash);
    const objectName = relative.slice(firstSlash + 1);
    if (!sourceBucket || !objectName) continue;

    const url = `${supabaseUrl}/storage/v1/object/${encodeURIComponent(bucket)}/${encodePath(objectName)}`;
    const body = await readFile(filePath);
    const response = await fetch(url, {
      method: "POST",
      headers: {
        apikey: secretKey,
        authorization: `Bearer ${secretKey}`,
        "content-type": "application/octet-stream",
        "x-upsert": "false",
      },
      body,
    });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 1000);
      throw new Error(`Staging Storage upload failed (${response.status}): ${detail}`);
    }
    uploaded += 1;
  }
  return uploaded;
}

async function mainRestore(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const packagePath = path.resolve(args.file || args.package || "");
  if (!packagePath)
    throw new Error("Usage: backup-restore --file <package.vortexbak> --manifest <manifest.json>");

  const manifestPath = path.resolve(args.manifest || `${packagePath}.manifest.json`);
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as RestoreManifest;
  if (manifest.scope !== "complete_database_and_storage_objects") {
    throw new Error(
      "Refusing restore: package scope is not a complete database and Storage snapshot",
    );
  }
  if (manifest.encryption.algorithm !== "AES-256-GCM") {
    throw new Error("Refusing restore: unsupported encryption algorithm");
  }

  const packageHash = await sha256File(packagePath);
  if (packageHash !== manifest.package_sha256) {
    throw new Error("Package SHA-256 does not match its manifest; refusing restore");
  }

  const keyText = args.key ? args.key : process.env.BACKUP_ENCRYPTION_KEY_BASE64?.trim();
  const key = keyText
    ? Buffer.from(keyText, "base64")
    : createHash("sha256")
        .update(`vortex-backup:${requiredEnv("SUPABASE_SECRET_KEY")}`)
        .digest();

  if (key.length !== 32) throw new Error("Restore key must decode to exactly 32 bytes");

  const stagingAdminUrl = requiredEnv("RESTORE_ADMIN_DATABASE_URL");
  const stagingDbName = args["staging-db"] || process.env.RESTORE_STAGING_DB_NAME?.trim();
  if (!stagingDbName) throw new Error("Missing --staging-db or RESTORE_STAGING_DB_NAME");
  if (["postgres", "template0", "template1", "_supabase"].includes(stagingDbName)) {
    throw new Error("Refusing staging database name that may replace an infrastructure database");
  }

  if (process.env.RESTORE_ALLOW_PRODUCTION?.trim().toLowerCase() === "true") {
    throw new Error(
      "Explicit production restore is blocked in this CLI; use a staging database only",
    );
  }

  const workDir = await stat(packagePath).then(() =>
    path.resolve(args["work-dir"] || ".restore-staging"),
  );
  await rm(workDir, { recursive: true, force: true });
  await mkdir(workDir, { recursive: true, mode: 0o700 });
  try {
    const archivePath = path.join(workDir, "snapshot.tar.gz");
    await decryptPackage(packagePath, key, archivePath);

    const archiveEntries = await runCommand("tar", ["-tzf", archivePath], process.env);
    if (!archiveEntries.split(/\r?\n/).some((line) => line === "database.dump")) {
      throw new Error("Archive verification failed: database.dump missing");
    }

    const extractDir = path.join(workDir, "extracted");
    await mkdir(extractDir, { recursive: true, mode: 0o700 });
    await runCommand("tar", ["-xzf", archivePath, "-C", extractDir], process.env);

    const pgVersion = (await runCommand("pg_restore", ["--version"], process.env)).trim();
    if (!pgVersion.includes("17."))
      throw new Error(`PostgreSQL 17 restore client required, found: ${pgVersion}`);

    const dbDump = path.join(extractDir, "database.dump");
    await runCommand("pg_restore", ["--list", dbDump], process.env);

    const adminEnv = postgresEnv(stagingAdminUrl);
    await runCommand(
      "createdb",
      ["--no-password", "--template=template0", stagingDbName],
      adminEnv,
    );
    const stagingUrl = stagingAdminUrl.replace(/\/[^/]+$/, `/${encodeURIComponent(stagingDbName)}`);
    const stagingEnv = postgresEnv(stagingUrl);
    const stagingExcludes = [
      "realtime",
      "vault",
      "auth",
      "storage",
      "supabase_migrations",
      "extensions",
      "graphql",
      "graphql_public",
      "pgsodium",
      "_analytics",
      "net",
    ];
    const pgRestoreArgs = ["--no-owner", "--no-privileges", "--dbname", stagingDbName];
    for (const schema of stagingExcludes) pgRestoreArgs.push("--exclude-schema", schema);
    pgRestoreArgs.push(dbDump);
    await runCommand("pg_restore", pgRestoreArgs, stagingEnv);

    // Globals and platform roles are not restored into staging; they are
    // infrastructure configuration and require a separate superuser review.
    const globalsPath = path.join(extractDir, "globals.sql");
    void globalsPath;

    let storageUploaded = 0;
    const stagingStorageBucket =
      args["staging-storage-bucket"] || process.env.RESTORE_STAGING_STORAGE_BUCKET?.trim();
    if (stagingStorageBucket) {
      const storageArchive = path.join(extractDir, "storage.tar.gz");
      const storageDir = path.join(workDir, "storage");
      await mkdir(storageDir, { recursive: true, mode: 0o700 });
      await runCommand("tar", ["-xzf", storageArchive, "-C", storageDir], process.env);
      const supabaseUrl = requiredEnv("SUPABASE_URL").replace(/\/$/, "");
      const secretKey = requiredEnv("SUPABASE_SECRET_KEY");
      storageUploaded = await uploadStorageDirectory(
        path.join(storageDir, "storage"),
        supabaseUrl,
        secretKey,
        stagingStorageBucket,
      );
    }

    console.log(
      JSON.stringify(
        {
          ok: true,
          backup_id: manifest.backup_id,
          staging_database: stagingDbName,
          staging_storage_bucket: stagingStorageBucket || null,
          storage_objects_uploaded: storageUploaded,
          restored_at: new Date().toISOString(),
        },
        null,
        2,
      ),
    );
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("/backup-worker/restore.js")) {
  void mainRestore().catch((error) => {
    console.error(`[backup-restore] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
