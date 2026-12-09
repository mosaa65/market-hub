import { strict as assert } from "node:assert";
import { createCipheriv, randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";
import { decryptPackage } from "./restore";

const MAGIC = Buffer.from("VTXDBAK1");

describe("backup package round-trip", () => {
  it("decrypts an AES-256-GCM package and preserves the complete archive bytes", async () => {
    const workDir = await mkdtemp(path.join(tmpdir(), "vortex-backup-test-"));
    try {
      const payload = Buffer.from("complete database and storage archive payload");
      const key = randomBytes(32);
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const ciphertext = Buffer.concat([cipher.update(payload), cipher.final()]);
      const tag = cipher.getAuthTag();
      const packagePath = path.join(workDir, "test.vortexbak");
      const outputPath = path.join(workDir, "archive.tar.gz");

      await writeFile(packagePath, Buffer.concat([MAGIC, iv, tag, ciphertext]), { mode: 0o600 });
      await decryptPackage(packagePath, key, outputPath);

      assert.deepEqual(await readFile(outputPath), payload);
      assert.equal((await readFile(packagePath)).subarray(0, 8).equals(MAGIC), true);
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it("rejects a package with invalid magic", async () => {
    const workDir = await mkdtemp(path.join(tmpdir(), "vortex-backup-invalid-"));
    try {
      const packagePath = path.join(workDir, "invalid.vortexbak");
      await writeFile(packagePath, Buffer.alloc(36, 1));
      await assert.rejects(
        () => decryptPackage(packagePath, randomBytes(32), path.join(workDir, "out.tar.gz")),
        /magic is invalid/,
      );
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });
});
