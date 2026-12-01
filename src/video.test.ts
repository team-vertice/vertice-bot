// The broadcaster without ffmpeg or network: only its tuning and lifecycle.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { VideoBroadcaster } from "./video.ts";

const base = {
  // Never called: the tests keep the player empty (no track to open).
  open: async () => ({ url: "http://127.0.0.1:1/never" }),
  state: () => ({ id: null, position: 0, paused: false }),
};

describe("VideoBroadcaster", () => {
  it("rejects a cpuUsed outside the libvpx range", () => {
    assert.throws(
      () => new VideoBroadcaster({ ...base, cpuUsed: 17 }),
      /cpuUsed/,
    );
    assert.throws(
      () => new VideoBroadcaster({ ...base, cpuUsed: -1 }),
      /cpuUsed/,
    );
  });

  it("rejects a non-positive thread count", () => {
    assert.throws(
      () => new VideoBroadcaster({ ...base, threads: 0 }),
      /threads/,
    );
  });

  it("starts and stops without opening a stream", () => {
    const video = new VideoBroadcaster(base);
    assert.equal(video.running, false);
    video.start();
    assert.equal(video.running, true);
    video.stop();
    assert.equal(video.running, false);
    // Stopping twice is safe.
    video.stop();
    assert.equal(video.running, false);
  });
});
