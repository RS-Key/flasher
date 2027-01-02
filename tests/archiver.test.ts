import { describe, expect, it, vi } from "vitest";

vi.mock("../worker/preview-archiver", () => ({ PreviewArchiver: class {} }));

import worker from "../worker/archiver";

describe("Preview task Queue", () => {
  it("defers queued tasks and skips reconciliation in read-only mode", async () => {
    const env = { READ_ONLY: "1" };
    const waitUntil = vi.fn();
    const retryAll = vi.fn();
    const ack = vi.fn();
    await worker.scheduled({}, env, { waitUntil });
    await worker.queue({ retryAll, messages: [{ ack }] } as never, env);
    expect(waitUntil).not.toHaveBeenCalled();
    expect(retryAll).toHaveBeenCalledWith({ delaySeconds: 3600 });
    expect(ack).not.toHaveBeenCalled();
  });

  it("archives one build and schedules cleanup after 24 hours", async () => {
    const archive = vi.fn(async () => "created" as const);
    const send = vi.fn();
    const ack = vi.fn();

    await worker.queue({
      messages: [{
        body: { schemaVersion: 1, type: "archive-preview", buildId: "123:2" },
        ack,
      }],
    } as never, {
      PREVIEW_ARCHIVER: { getByName: () => ({ archive }) },
      PREVIEW_TASKS: { send },
    } as never);

    expect(archive).toHaveBeenCalledWith("123:2");
    expect(send).toHaveBeenCalledWith(
      { schemaVersion: 1, type: "cleanup-preview", buildId: "123:2" },
      { delaySeconds: 86_400 },
    );
    expect(ack).toHaveBeenCalledOnce();
  });

  it("leaves a failed archive task for Queue retry handling", async () => {
    const ack = vi.fn();
    await expect(worker.queue({
      messages: [{
        body: { schemaVersion: 1, type: "archive-preview", buildId: "123:2" },
        ack,
      }],
    } as never, {
      PREVIEW_ARCHIVER: {
        getByName: () => ({ archive: async () => { throw new Error("archive failed"); } }),
      },
    } as never)).rejects.toThrow("archive failed");
    expect(ack).not.toHaveBeenCalled();
  });
});
