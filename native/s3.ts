// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { createReadStream } from "node:fs";
import {
  DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand,
  S3Client, type HeadObjectCommandOutput, type S3ClientConfig,
} from "@aws-sdk/client-s3";
import type { ObjectBucket, StoragePage, StoragePutOptions } from "../worker/storage";
import { checksum, keyParts, stageObject } from "./objects";

function isMissing(error: unknown): boolean {
  return (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404;
}

function objectInfo(key: string, object: Partial<HeadObjectCommandOutput>) {
  const etag = (object.ETag ?? "").replace(/^"|"$/g, "");
  const sha256 = object.Metadata?.sha256;
  return {
    key,
    size: object.ContentLength ?? 0,
    uploaded: object.LastModified ?? new Date(0),
    etag,
    version: object.VersionId ?? etag,
    storageClass: object.StorageClass ?? "Standard",
    checksums: checksum(sha256 && /^[0-9a-f]{64}$/.test(sha256) ? sha256 : undefined),
    customMetadata: object.Metadata,
    httpMetadata: {
      contentType: object.ContentType,
      contentDisposition: object.ContentDisposition,
      contentLanguage: object.ContentLanguage,
      contentEncoding: object.ContentEncoding,
      cacheControl: object.CacheControl,
      cacheExpiry: object.Expires,
    },
  };
}

export class S3Bucket implements ObjectBucket {
  readonly client: S3Client;
  readonly #options: { abortSignal?: AbortSignal };

  constructor(
    readonly bucket: string,
    config: Pick<S3ClientConfig, "endpoint" | "region" | "credentials">,
    signal?: AbortSignal,
  ) {
    this.#options = { abortSignal: signal };
    this.client = new S3Client({
      ...config,
      forcePathStyle: true,
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
      requestHandler: { connectionTimeout: 5000, requestTimeout: 120000, throwOnRequestTimeout: true },
    });
  }

  #object(key: string) {
    keyParts(key);
    return { Bucket: this.bucket, Key: key };
  }

  async head(key: string) {
    try {
      return objectInfo(key, await this.client.send(new HeadObjectCommand(this.#object(key)), this.#options));
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }

  async get(key: string) {
    try {
      const result = await this.client.send(new GetObjectCommand(this.#object(key)), this.#options);
      if (!result.Body) throw new Error("S3 returned no object body.");
      return { ...objectInfo(key, result), body: result.Body.transformToWebStream() as ReadableStream };
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }

  async put(key: string, value: ReadableStream | Blob, options: StoragePutOptions) {
    const target = this.#object(key);
    await stageObject(value, options, async (path, size, sha256) => {
      const body = createReadStream(path);
      try {
        await this.client.send(new PutObjectCommand({
          ...target,
          Body: body,
          ContentLength: size,
          ContentType: options.httpMetadata?.contentType,
          ContentDisposition: options.httpMetadata?.contentDisposition,
          CacheControl: options.httpMetadata?.cacheControl,
          Metadata: { ...options.customMetadata, sha256 },
        }), this.#options);
      } finally {
        body.destroy();
      }
    });
  }

  async delete(keys: string | string[]) {
    for (const key of [keys].flat()) {
      await this.client.send(new DeleteObjectCommand(this.#object(key)), this.#options);
    }
  }

  async list(options: R2ListOptions): Promise<StoragePage> {
    const page = await this.client.send(new ListObjectsV2Command({
      Bucket: this.bucket,
      Prefix: options.prefix,
      ContinuationToken: options.cursor,
      MaxKeys: options.limit,
    }), this.#options);
    const objects = [];
    for (const entry of page.Contents ?? []) {
      if (!entry.Key) continue;
      const object = options.include?.length
        ? await this.head(entry.Key)
        : objectInfo(entry.Key, {
          ContentLength: entry.Size,
          ETag: entry.ETag,
          LastModified: entry.LastModified,
          StorageClass: entry.StorageClass,
        });
      if (object) objects.push(object);
    }
    if (page.IsTruncated && !page.NextContinuationToken) throw new Error("S3 did not return a continuation token.");
    return page.NextContinuationToken
      ? { objects, truncated: true, cursor: page.NextContinuationToken }
      : { objects, truncated: false };
  }
}
