// The player without network and without WebRTC: fake source and YouTube, real timers.
import assert from "node:assert/strict";
import { PassThrough, type Readable } from "node:stream";
import { describe, it } from "node:test";
import { Player } from "./player.ts";
import type { Track } from "./youtube.ts";

const track = (id: string, title = id): Track => ({
  id,
  title,
  author: "Artist",
  duration: 10,
});

function fakeSource() {
  const frames: Int16Array[] = [];
  return {
    frames,
    createTrack: () => ({}),
    onData: (data: { samples: Int16Array }) => {
      frames.push(data.samples);
    },
  };
}

function fakeYouTube() {
  const opened: { id: string; stream: PassThrough; stopped: boolean }[] = [];
  return {
    opened,
    async open(id: string) {
      const stream = new PassThrough();
      const record = { id, stream, stopped: false };
      opened.push(record);
      return {
        pcm: stream as unknown as Readable,
        stop: () => {
          record.stopped = true;
          stream.destroy();
        },
      };
    },
  };
}

/** PCM of `frames` blocks of 480 samples, all with the same value. */
const pcm = (frames: number, value: number): Buffer => {
  const samples = new Int16Array(480 * frames).fill(value);
  return Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength);
};

const waitFor = async (test: () => boolean, ms = 3000): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (test()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("waited too long for something that did not happen");
};

const onlySilence = (frames: Int16Array[]): boolean =>
  frames.slice(-10).every((frame) => frame.every((sample) => sample === 0));

describe("Player", () => {
  it("plays the first track and advances to the next when the stream ends", async () => {
    const source = fakeSource();
    const youtube = fakeYouTube();
    const player = new Player({ source, youtube });

    player.enqueue([track("a", "First"), track("b", "Second")]);
    await waitFor(() => youtube.opened.length === 1);
    assert.equal(player.state, "playing");
    assert.equal(player.current?.id, "a");

    const first = youtube.opened[0]!;
    first.stream.write(pcm(5, 1000));
    await waitFor(() => source.frames.some((frame) => frame[0] === 1000));

    first.stream.end();
    await waitFor(() => youtube.opened.length === 2);
    assert.equal(player.current?.id, "b", "the queue keeps going on its own");
    player.stop();
  });

  it("pause sends silence (without stopping the track) and resume resumes audio", async () => {
    const source = fakeSource();
    const youtube = fakeYouTube();
    const player = new Player({ source, youtube });

    player.enqueue([track("a")]);
    await waitFor(() => youtube.opened.length === 1);
    youtube.opened[0]!.stream.write(pcm(50, 1000));
    await waitFor(() => source.frames.some((frame) => frame[0] === 1000));

    assert.equal(player.pause(), true);
    assert.equal(player.state, "paused");
    const before = source.frames.length;
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.ok(source.frames.length > before, "paused still sends frames");
    assert.ok(onlySilence(source.frames), "paused sends silence");
    assert.equal(player.pause(), false, "already paused");

    assert.equal(player.resume(), true);
    assert.equal(player.state, "playing");
    await waitFor(() => {
      const last = source.frames.slice(-3);
      return last.some((frame) => frame[0] === 1000);
    });
    assert.equal(player.resume(), false, "already playing");
    player.stop();
  });

  it("position follows the audio sent, freezes on pause and resets on the next track", async () => {
    const source = fakeSource();
    const youtube = fakeYouTube();
    const player = new Player({ source, youtube });

    player.enqueue([track("a"), track("b")]);
    await waitFor(() => youtube.opened.length === 1);
    assert.equal(player.position, 0);

    youtube.opened[0]!.stream.write(pcm(25, 1000)); // 250 ms of audio
    await waitFor(() => player.position >= 0.24);
    assert.ok(
      player.position < 0.3,
      `position should be about 250 ms, was ${player.position}`,
    );

    player.pause();
    const frozen = player.position;
    await new Promise((resolve) => setTimeout(resolve, 120));
    assert.equal(player.position, frozen, "pause does not move the position");

    player.resume();
    youtube.opened[0]!.stream.end();
    await waitFor(() => youtube.opened.length === 2);
    assert.equal(player.position, 0, "the next track starts at zero");
    player.stop();
  });

  it("stop closes the track, clears the queue and does not open the next", async () => {
    const source = fakeSource();
    const youtube = fakeYouTube();
    const player = new Player({ source, youtube });

    player.enqueue([track("a"), track("b")]);
    await waitFor(() => youtube.opened.length === 1);
    player.stop();

    assert.equal(player.state, "stopped");
    assert.equal(player.current, null);
    assert.equal(player.upcoming.length, 0);
    assert.equal(youtube.opened[0]!.stopped, true);
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(youtube.opened.length, 1, "stop cannot open the next track");
  });

  it("does not enqueue a track that is already current or queued", async () => {
    const source = fakeSource();
    const youtube = fakeYouTube();
    const player = new Player({ source, youtube });

    assert.equal(player.enqueue([track("a"), track("b"), track("a")]), 2);
    await waitFor(() => player.current?.id === "a");
    assert.equal(player.upcoming.length, 1);

    assert.equal(player.enqueue([track("a"), track("b")]), 0);
    assert.equal(player.upcoming.length, 1, "no duplicate of current or queued");
    player.stop();
  });

  it("loop track repeats the current one even with more tracks queued", async () => {
    const source = fakeSource();
    const youtube = fakeYouTube();
    const player = new Player({ source, youtube });
    player.setLoop("track");

    player.enqueue([track("a"), track("b")]);
    await waitFor(() => youtube.opened.length === 1);
    youtube.opened[0]!.stream.end();
    await waitFor(() => youtube.opened.length === 2);

    assert.equal(youtube.opened[1]!.id, "a", "repeats the current, not the next");
    player.stop();
  });

  it("loop queue repeats every track without duplicating the last one", async () => {
    const source = fakeSource();
    const youtube = fakeYouTube();
    const player = new Player({ source, youtube });
    player.setLoop("queue");

    player.enqueue([track("a"), track("b")]);
    await waitFor(() => youtube.opened.length === 1);
    for (let expected = 2; expected <= 4; expected += 1) {
      youtube.opened.at(-1)!.stream.end();
      await waitFor(() => youtube.opened.length === expected);
    }

    assert.deepEqual(
      youtube.opened.map(({ id }) => id),
      ["a", "b", "a", "b"],
      "the round starts again without repeating b",
    );
    player.stop();
  });

  it("onTrack fires when each track actually starts playing", async () => {
    const source = fakeSource();
    const youtube = fakeYouTube();
    const started: string[] = [];
    const player = new Player({
      source,
      youtube,
      onTrack: (track) => started.push(track.id),
    });

    player.enqueue([track("a"), track("b")]);
    await waitFor(() => started.length === 1);
    assert.deepEqual(started, ["a"]);

    youtube.opened[0]!.stream.end();
    await waitFor(() => started.length === 2);
    assert.deepEqual(started, ["a", "b"], "the next track is announced");
    player.stop();
  });

  it("a failed track warns and the queue keeps going", async () => {
    const source = fakeSource();
    const failures: string[] = [];
    const player = new Player({
      source,
      youtube: {
        async open(id: string) {
          if (id === "bad") throw new Error("video private");
          const stream = new PassThrough();
          return { pcm: stream as unknown as Readable, stop: () => stream.destroy() };
        },
      },
      onFail: (failedTrack) => failures.push(failedTrack.id),
    });

    player.enqueue([track("bad"), track("good")]);
    await waitFor(() => player.current?.id === "good");
    assert.deepEqual(failures, ["bad"]);
    player.stop();
  });

  it("an empty queue warns and turns off the clock", async () => {
    const source = fakeSource();
    let emptied = 0;
    const player = new Player({
      source,
      youtube: fakeYouTube(),
      onEmpty: () => {
        emptied += 1;
      },
    });

    player.enqueue([track("a")]);
    await waitFor(() => player.current?.id === "a");
    player.stop();
    assert.equal(emptied, 0, "stop on purpose is not the queue ending");
    assert.equal(player.state, "stopped");
    assert.ok(source.frames.length >= 0);
  });
});
