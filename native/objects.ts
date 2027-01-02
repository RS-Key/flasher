// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { createHash } from "node:crypto";
import { createWriteStream, constants, type Stats } from "node:fs";
import { lstat, mkdir, mkdtemp, open, readdir, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ObjectBucket, StorageObject, StoragePage, StoragePutOptions } from "../worker/storage";

const stagePrefix = ".flasher-stage-";
export const MAX_OBJECT_SIZE = 96 * 1024 * 1024;

export function keyParts(key: string): string[] {
  const parts = key.split("/");
  if (parts[0].startsWith(stagePrefix) ||
      parts.some((part) => !part || part === "." || part === ".." || /[\\\p{Cc}]/u.test(part))) {
    throw new Error("Invalid object key.");
  }
  return parts;
}

export function missingFile(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

export function checksum(sha256?: string): R2Checksums {
  return {
    sha256: sha256 ? Uint8Array.from(Buffer.from(sha256, "hex")).buffer : undefined,
    toJSON: () => sha256 ? { sha256 } : {},
  };
}

export async function stageObject<T>(
  value: ReadableStream | Blob,
  options: StoragePutOptions,
  publish: (path: string, size: number, sha256: string) => Promise<T>,
  root = tmpdir(),
): Promise<T> {
  const directory = await mkdtemp(join(root, stagePrefix));
  const path = join(directory, "object");
  try {
    let size = 0;
    const hash = createHash("sha256");
    const verify = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        size += chunk.length;
        if (size > MAX_OBJECT_SIZE) return callback(new Error("Object is too large."));
        hash.update(chunk);
        callback(null, chunk);
      },
    });
    const body = value instanceof Blob ? value.stream() : value;
    await pipeline(
      Readable.fromWeb(body as import("node:stream/web").ReadableStream),
      verify,
      createWriteStream(path, { flags: "wx", mode: 0o600 }),
    );
    const sha256 = hash.digest("hex");
    if (sha256 !== Buffer.from(options.sha256).toString("hex")) throw new Error("Object SHA-256 mismatch.");
    const file = await open(path, "r");
    try {
      await file.sync();
    } finally {
      await file.close();
    }
    return await publish(path, size, sha256);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function hashFile(path: string) {
  const hash = createHash("sha256");
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  for await (const chunk of file.createReadStream()) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}

export class DiskBucket implements ObjectBucket {
  readonly root: string;
  // Metadata for imported objects is derived from the files. A restart can rebuild the hash cache.
  #metadata = new Map<string, { version: string; sha256: string; options?: StoragePutOptions }>();

  constructor(root: string) {
    this.root = resolve(root);
  }

  async #path(key: string, create = false): Promise<string> {
    const parts = keyParts(key);
    const filename = parts.pop()!;
    let directory = this.root;
    for (const part of parts) {
      directory = join(directory, part);
      if (create) await mkdir(directory, { mode: 0o700 }).catch((error) => {
        if (error.code !== "EEXIST") throw error;
      });
      if (!(await lstat(directory)).isDirectory()) throw new Error("Object parent is not a directory.");
    }
    return join(directory, filename);
  }

  #version(stat: Stats): string {
    return `${stat.ino}-${stat.mtimeMs}-${stat.ctimeMs}-${stat.size}`;
  }

  #object(key: string, stat: Stats): StorageObject {
    if (!stat.isFile()) throw new Error("Object is not a regular file.");
    const version = this.#version(stat);
    const cached = this.#metadata.get(key);
    const metadata = cached?.version === version ? cached : undefined;
    return {
      key,
      version,
      size: stat.size,
      etag: metadata?.sha256 ?? version,
      uploaded: stat.mtime,
      storageClass: "Standard",
      checksums: checksum(metadata?.sha256),
      httpMetadata: metadata?.options?.httpMetadata,
      customMetadata: metadata?.sha256 ? { ...metadata.options?.customMetadata, sha256: metadata.sha256 } : undefined,
    };
  }

  async head(key: string): Promise<StorageObject | null> {
    try {
      return this.#object(key, await lstat(await this.#path(key)));
    } catch (error) {
      if (missingFile(error)) return null;
      throw error;
    }
  }

  async get(key: string) {
    try {
      const file = await open(await this.#path(key), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const object = this.#object(key, await file.stat());
        const body = Readable.toWeb(file.createReadStream()) as ReadableStream;
        return { ...object, body };
      } catch (error) {
        await file.close();
        throw error;
      }
    } catch (error) {
      if (missingFile(error)) return null;
      throw error;
    }
  }

  async put(key: string, value: ReadableStream | Blob, options: StoragePutOptions) {
    const target = await this.#path(key, true);
    await stageObject(value, options, async (path, _size, sha256) => {
      const { ino } = await lstat(path);
      await rename(path, target);
      const dir = await open(dirname(target), "r");
      try {
        await dir.sync();
      } finally {
        await dir.close();
      }
      const stat = await lstat(target);
      if (stat.ino === ino) this.#metadata.set(key, { version: this.#version(stat), sha256, options });
    }, this.root);
  }

  async delete(keys: string | string[]) {
    for (const key of [keys].flat()) {
      try {
        await rm(await this.#path(key), { force: true });
        this.#metadata.delete(key);
      } catch (error) {
        if (!missingFile(error)) throw error;
      }
    }
  }

  async #keys(directory = this.root, prefix = ""): Promise<string[]> {
    const keys: string[] = [];
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (!prefix && entry.name.startsWith(stagePrefix)) continue;
      const key = prefix + entry.name;
      if (entry.isDirectory()) keys.push(...await this.#keys(join(directory, entry.name), key + "/"));
      else if (entry.isFile()) keys.push(key);
      else throw new Error("Storage contains an entry that is not a file or directory.");
    }
    return keys;
  }

  async list(options: R2ListOptions): Promise<StoragePage> {
    const cursor = options.cursor ? Buffer.from(options.cursor, "base64url").toString("utf8") : "";
    const keys = (await this.#keys()).filter((key) => key.startsWith(options.prefix ?? "") && key > cursor).sort();
    const limit = options.limit ?? 1000;
    const page = keys.slice(0, limit);
    const objects: StorageObject[] = [];
    for (const key of page) {
      let object = await this.head(key);
      if (!object) continue;
      if (key.startsWith("releases/") && options.include?.includes("customMetadata") && !object.customMetadata?.sha256) {
        const sha256 = await hashFile(await this.#path(key));
        this.#metadata.set(key, { version: object.version, sha256 });
        object = await this.head(key);
      }
      if (object) objects.push(object);
    }
    return keys.length > limit
      ? { objects, truncated: true, cursor: Buffer.from(page.at(-1)!).toString("base64url") }
      : { objects, truncated: false };
  }
}

export async function listAll(bucket: ObjectBucket, prefix = "") {
  const objects: StorageObject[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix, cursor });
    objects.push(...page.objects);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return objects;
}
