// The fork's patch of @sendspin/sendspin-js adds the artwork@v1 role on the
// wire aiosendspin 14 speaks: channels in client/state, images as an announce
// followed by parts. The SDK hands the binary messages over as received.
import { afterEach, describe, expect, it, vi } from "vitest";
import { SendspinCore } from "@sendspin/sendspin-js";
import { sendspinCoreHarness } from "../fixtures/sendspinCore";

const channel = {
  source: "album" as const,
  format: "jpeg" as const,
  width: 320,
  height: 320,
};

// aiosendspin models/artwork.py: type(1) flags(1) timestamp_us(8) total_size(4)
function announce(channelNumber: number, timestampUs: bigint, size: number) {
  const frame = new Uint8Array(14);
  const view = new DataView(frame.buffer);
  frame[0] = 8 + channelNumber;
  frame[1] = 0x02;
  view.setBigInt64(2, timestampUs, false);
  view.setUint32(10, size, false);
  return frame;
}
const part = (channelNumber: number, bytes: number[]) =>
  new Uint8Array([8 + channelNumber, 0, ...bytes]);
const cancel = (channelNumber: number) =>
  new Uint8Array([8 + channelNumber, 0x01]);

afterEach(() => vi.useRealTimers());

describe("Sendspin artwork SDK role", () => {
  it("declares its channels in client/state, not in the hello", () => {
    const { hello, activate, sent } = sendspinCoreHarness({
      supportedRoles: ["metadata@v1", "artwork@v1"],
      artworkChannels: [channel],
    });
    const payload = hello().payload;
    expect(payload.supported_roles).toEqual(["metadata@v1", "artwork@v1"]);
    expect(payload).not.toHaveProperty("artwork@v1_support");
    expect(payload).not.toHaveProperty("player@v1_support");

    // No player role, so the state does not wait for the clock to sync.
    activate(["metadata@v1", "artwork@v1"]);
    expect(sent("client/state")).toHaveLength(1);
    expect(sent("client/state")[0].payload).toEqual({
      available: true,
      artwork: { channels: [channel] },
    });
  });

  it("leaves the artwork object out while the role is not active", () => {
    const { activate, sent } = sendspinCoreHarness({
      supportedRoles: ["metadata@v1", "artwork@v1"],
      artworkChannels: [channel],
    });
    activate(["metadata@v1"]);
    expect(sent("client/state")[0].payload).toEqual({ available: true });
    activate(["metadata@v1", "artwork@v1"]);
    expect(sent("client/state")[1].payload.artwork).toEqual({
      channels: [channel],
    });
  });

  it("requires one to four channels for the artwork role", () => {
    const make = (artworkChannels?: (typeof channel)[]) =>
      new SendspinCore({
        storage: null,
        supportedRoles: ["artwork@v1"],
        artworkChannels,
      });
    expect(() => make()).toThrow(RangeError);
    expect(() => make([])).toThrow(RangeError);
    expect(() => make(Array(5).fill(channel))).toThrow(RangeError);
    expect(() => make(Array(4).fill(channel))).not.toThrow();
  });

  it("routes announce, part and cancel messages only in an active artwork stream", () => {
    const { core, activate, receive, binary } = sendspinCoreHarness({
      supportedRoles: ["metadata@v1", "artwork@v1"],
      artworkChannels: [channel],
    });
    const onStart = vi.fn();
    const onFrame = vi.fn();
    const onEnd = vi.fn();
    core.onArtworkStreamStart = onStart;
    core.onArtworkFrame = onFrame;
    core.onArtworkStreamEnd = onEnd;
    const frames = [
      announce(0, 1_234_567n, 3),
      part(0, [0xff, 0xd8]),
      part(0, [0xd9]),
      cancel(0),
    ];

    binary(frames[0]);
    expect(onFrame).not.toHaveBeenCalled();

    activate(["metadata@v1", "artwork@v1"]);
    receive("stream/start", { artwork: { channels: [channel] } });
    expect(onStart).toHaveBeenCalledWith({ channels: [channel] });
    for (const frame of frames) binary(frame);
    expect(onFrame.mock.calls.map(([frame]) => frame)).toEqual(frames);
    // audio chunks and unknown types never reach the artwork callback
    binary(new Uint8Array(13).fill(0).with(0, 4));
    binary(new Uint8Array([12, 0]));
    expect(onFrame).toHaveBeenCalledTimes(frames.length);

    // a player-only stream/end leaves the artwork stream running
    receive("stream/end", { roles: ["player"] });
    expect(onEnd).not.toHaveBeenCalled();
    receive("stream/end", { roles: ["artwork"] });
    expect(onEnd).toHaveBeenCalledTimes(1);
    binary(frames[0]);
    expect(onFrame).toHaveBeenCalledTimes(frames.length);
  });

  it("ends the artwork stream when the role is revoked or the transport closes", () => {
    const { core, activate, receive, binary, closeTransport } =
      sendspinCoreHarness({
        supportedRoles: ["metadata@v1", "artwork@v1"],
        artworkChannels: [channel],
      });
    const onStart = vi.fn();
    const onFrame = vi.fn();
    const onEnd = vi.fn();
    core.onArtworkStreamStart = onStart;
    core.onArtworkFrame = onFrame;
    core.onArtworkStreamEnd = onEnd;

    activate(["metadata@v1", "artwork@v1"]);
    receive("stream/start", { artwork: { channels: [channel] } });
    activate(["metadata@v1"]);
    expect(onEnd).toHaveBeenCalledTimes(1);
    // a stream/start for a role that is not active is not an artwork stream
    receive("stream/start", { artwork: { channels: [channel] } });
    expect(onStart).toHaveBeenCalledTimes(1);
    binary(cancel(0));
    expect(onFrame).not.toHaveBeenCalled();

    activate(["metadata@v1", "artwork@v1"]);
    receive("stream/start", { artwork: { channels: [channel] } });
    closeTransport();
    expect(onEnd).toHaveBeenCalledTimes(2);
  });
});
