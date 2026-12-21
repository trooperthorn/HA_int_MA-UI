import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const instances: Array<{
    config: Record<string, unknown>;
    clientId: string;
    pairingToken: string;
    isConnected: boolean;
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
    onConnectionClose?: () => void;
    timeSyncInfo: { synced: boolean };
    onArtworkStreamStart?: (config: {
      channels: Array<{ source: string; format: string }>;
    }) => void;
    onArtworkFrame?: (frame: Uint8Array) => void;
    onArtworkStreamEnd?: () => void;
  }> = [];
  return {
    instances,
    connection: vi.fn(async () => ({ readyState: 1, close: vi.fn() })),
    sendCommand: vi.fn(
      async (_command: string, ..._args: unknown[]): Promise<unknown> =>
        undefined,
    ),
  };
});

vi.mock("@sendspin/sendspin-js", () => ({
  loadSendspinClientIdentity: () => ({ clientId: "display-client" }),
  SendspinCore: class {
    clientId = "display-client";
    pairingToken = "display-token";
    isConnected = true;
    timeSyncInfo = { synced: true };
    onConnectionClose?: () => void;
    connect = vi.fn(async () => undefined);
    disconnect = vi.fn();
    constructor(readonly config: Record<string, unknown>) {
      mocks.instances.push(this);
    }
    getCurrentServerTimeUs() {
      return 500_000;
    }
  },
}));
vi.mock("@/plugins/sendspin-connection", () => ({
  createSendspinConnection: mocks.connection,
}));
vi.mock("@/plugins/api", () => ({ api: { sendCommand: mocks.sendCommand } }));

import {
  SendspinDisplaySession,
  displayStorage,
} from "@/plugins/sendspin-display";

// The current artwork wire (aiosendspin models/artwork.py): a 14-byte
// announce of type, flags, timestamp_us and total_size, then part messages.
function announce(channel: number, timestampUs: bigint, size: number) {
  const frame = new Uint8Array(14);
  const view = new DataView(frame.buffer);
  frame[0] = 8 + channel;
  frame[1] = 0x02;
  view.setBigInt64(2, timestampUs, false);
  view.setUint32(10, size, false);
  return frame;
}
const part = (channel: number, bytes: number[]) =>
  new Uint8Array([8 + channel, 0, ...bytes]);

const storageValues = new Map<string, string>();
const storage = {
  getItem: (key: string) => storageValues.get(key) ?? null,
  setItem: (key: string, value: string) => storageValues.set(key, value),
};

beforeEach(() => {
  storageValues.clear();
  vi.stubGlobal("localStorage", storage);
  mocks.instances.length = 0;
  mocks.connection.mockClear();
  mocks.sendCommand.mockReset();
  mocks.sendCommand.mockImplementation(async (command: string) =>
    command === "sendspin/display_capabilities"
      ? { api_version: 1, browser_display_pairing: true }
      : undefined,
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Sendspin browser display", () => {
  it("keeps its identity separate and pairs a metadata and artwork display", async () => {
    const scoped = displayStorage(storage);
    scoped.setItem("identity", "display-identity");
    expect(storage.getItem("identity")).toBeNull();
    expect(scoped.getItem("identity")).toBe("display-identity");

    const changes: unknown[] = [];
    const session = new SendspinDisplaySession((snapshot) =>
      changes.push(snapshot),
    );
    await session.start();
    expect(mocks.sendCommand).toHaveBeenCalledWith(
      "sendspin/display_capabilities",
      undefined,
      { suppressGlobalError: true },
    );
    expect(mocks.connection).toHaveBeenCalledWith("display-client");
    const core = mocks.instances[0];
    expect(core.config.supportedRoles).toEqual(["metadata@v1", "artwork@v1"]);
    expect(core.config.artworkChannels).toEqual([
      { source: "album", format: "jpeg", width: 640, height: 640 },
      { source: "artist", format: "jpeg", width: 320, height: 320 },
    ]);
    expect(core.config.unpairedAccess).toBe(false);
    expect(core.config.productName).toBe("Music Assistant Display");
    expect(mocks.sendCommand).toHaveBeenCalledWith(
      "sendspin/pair_web_player",
      { pairing_token: "display-token" },
      { suppressGlobalError: true },
    );
    expect(session.snapshot.status).toBe("ready");
    expect(session.getCurrentServerTimeUs()).toBe(500_000);
    (core.config.onStateChange as (state: unknown) => void)({
      serverState: { metadata: { title: "Current track" } },
    });
    expect(session.snapshot.metadata?.title).toBe("Current track");
    session.stop();
    expect(core.disconnect).toHaveBeenCalledWith("user_request");
    expect(session.snapshot.metadata).toBeNull();
    expect(changes.length).toBeGreaterThan(2);
  });

  it("retains a connected client after a pairing failure for explicit retry", async () => {
    mocks.sendCommand.mockImplementationOnce(async () => ({
      api_version: 1,
      browser_display_pairing: true,
    }));
    mocks.sendCommand.mockRejectedValueOnce(new Error("pairing unavailable"));
    const session = new SendspinDisplaySession(() => undefined);
    await session.start();
    expect(session.snapshot.status).toBe("failed");
    expect(mocks.instances).toHaveLength(1);
    await session.retryPairing();
    expect(mocks.instances).toHaveLength(1);
    expect(session.snapshot.status).toBe("ready");
    session.stop();
  });

  it("does not create a display client before the app advertises pairing support", async () => {
    mocks.sendCommand.mockResolvedValueOnce({ api_version: 0 });
    const session = new SendspinDisplaySession(() => undefined);
    await session.start();
    expect(session.snapshot.status).toBe("unsupported");
    expect(mocks.connection).not.toHaveBeenCalled();
    expect(mocks.instances).toHaveLength(0);
    await session.retryPairing();
    expect(session.snapshot.status).toBe("ready");
    session.stop();
  });

  it("shows timed binary album art and revokes it when the stream ends", async () => {
    vi.useFakeTimers();
    const createObjectURL = vi.fn(() => "blob:album-art");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });
    const session = new SendspinDisplaySession(() => undefined);
    await session.start();
    const core = mocks.instances[0];
    core.onArtworkStreamStart?.({
      channels: [{ source: "album", format: "jpeg" }],
    });
    core.onArtworkFrame?.(announce(0, 600_000n, 3));
    core.onArtworkFrame?.(part(0, [0xff, 0xd8]));
    expect(createObjectURL).not.toHaveBeenCalled();
    core.onArtworkFrame?.(part(0, [0xd9]));
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(session.snapshot.artworkUrls[0]).toBeNull();
    vi.advanceTimersByTime(99);
    expect(session.snapshot.artworkUrls[0]).toBeNull();
    vi.advanceTimersByTime(1);
    expect(session.snapshot.artworkUrls[0]).toBe("blob:album-art");
    core.onArtworkStreamEnd?.();
    expect(session.snapshot.artworkUrls[0]).toBeNull();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:album-art");
    session.stop();
  });

  it("drops a scheduled image on cancel and clears a channel on an empty announce", async () => {
    vi.useFakeTimers();
    const createObjectURL = vi.fn(() => "blob:album-art");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });
    const session = new SendspinDisplaySession(() => undefined);
    await session.start();
    const core = mocks.instances[0];
    core.onArtworkStreamStart?.({
      channels: [{ source: "album", format: "jpeg" }],
    });
    core.onArtworkFrame?.(announce(0, 500_000n, 1));
    core.onArtworkFrame?.(part(0, [1]));
    expect(session.snapshot.artworkUrls[0]).toBe("blob:album-art");
    // a scheduled replacement, cancelled before it is due
    core.onArtworkFrame?.(announce(0, 600_000n, 1));
    core.onArtworkFrame?.(part(0, [2]));
    core.onArtworkFrame?.(new Uint8Array([8, 0x01]));
    vi.advanceTimersByTime(200);
    expect(session.snapshot.artworkUrls[0]).toBe("blob:album-art");
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
    // total_size 0 clears the channel
    core.onArtworkFrame?.(announce(0, 500_000n, 0));
    expect(session.snapshot.artworkUrls[0]).toBeNull();
    expect(revokeObjectURL).toHaveBeenCalledTimes(2);
    session.stop();
  });

  /** A session whose clock has not synced, holding the current and the next cover. */
  async function unsyncedSession() {
    vi.useFakeTimers();
    let serial = 0;
    vi.stubGlobal("URL", {
      createObjectURL: vi.fn(() => `blob:image-${++serial}`),
      revokeObjectURL: vi.fn(),
    });
    const session = new SendspinDisplaySession(() => undefined);
    await session.start();
    const core = mocks.instances[0];
    core.timeSyncInfo.synced = false;
    core.onArtworkStreamStart?.({
      channels: [{ source: "album", format: "jpeg" }],
    });
    core.onArtworkFrame?.(announce(0, 400_000n, 1));
    core.onArtworkFrame?.(part(0, [1]));
    core.onArtworkFrame?.(announce(0, 5_500_000n, 1));
    core.onArtworkFrame?.(part(0, [2]));
    return { session, core };
  }

  it("holds images until the clock syncs, then shows only the one that is due", async () => {
    const { session, core } = await unsyncedSession();
    vi.advanceTimersByTime(1000);
    expect(session.snapshot.artworkUrls[0]).toBeNull();
    core.timeSyncInfo.synced = true;
    vi.advanceTimersByTime(50);
    expect(session.snapshot.artworkUrls[0]).toBe("blob:image-1");
    vi.advanceTimersByTime(4999);
    expect(session.snapshot.artworkUrls[0]).toBe("blob:image-1");
    vi.advanceTimersByTime(1);
    expect(session.snapshot.artworkUrls[0]).toBe("blob:image-2");
    session.stop();
  });

  it("cancels only the scheduled image, before and after the clock syncs", async () => {
    const { session, core } = await unsyncedSession();
    core.onArtworkFrame?.(new Uint8Array([8, 0x01]));
    core.onArtworkFrame?.(announce(0, 5_500_000n, 1));
    core.onArtworkFrame?.(part(0, [3]));
    core.timeSyncInfo.synced = true;
    // arrives before the next look at the clock; what was held goes first
    core.onArtworkFrame?.(new Uint8Array([8, 0x01]));
    expect(session.snapshot.artworkUrls[0]).toBe("blob:image-1");
    vi.advanceTimersByTime(10_000);
    expect(session.snapshot.artworkUrls[0]).toBe("blob:image-1");
    session.stop();
  });

  it("drops held images when their channel changes or the stream ends", async () => {
    const { session, core } = await unsyncedSession();
    core.onArtworkStreamStart?.({
      channels: [{ source: "album", format: "png" }],
    });
    core.timeSyncInfo.synced = true;
    vi.advanceTimersByTime(10_000);
    expect(session.snapshot.artworkUrls[0]).toBeNull();
    core.timeSyncInfo.synced = false;
    core.onArtworkFrame?.(announce(0, 400_000n, 1));
    core.onArtworkFrame?.(part(0, [3]));
    core.onArtworkStreamEnd?.();
    core.timeSyncInfo.synced = true;
    vi.advanceTimersByTime(10_000);
    expect(session.snapshot.artworkUrls[0]).toBeNull();
    session.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("retains an unchanged artwork channel when the other channel is reconfigured", async () => {
    let serial = 0;
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", {
      createObjectURL: vi.fn(() => `blob:image-${++serial}`),
      revokeObjectURL,
    });
    const session = new SendspinDisplaySession(() => undefined);
    await session.start();
    const core = mocks.instances[0];
    core.onArtworkStreamStart?.({
      channels: [
        { source: "album", format: "jpeg" },
        { source: "artist", format: "jpeg" },
      ],
    });
    for (const channel of [0, 1]) {
      core.onArtworkFrame?.(announce(channel, 500_000n, 1));
      core.onArtworkFrame?.(part(channel, [channel]));
    }
    expect(session.snapshot.artworkUrls).toEqual([
      "blob:image-1",
      "blob:image-2",
    ]);
    core.onArtworkStreamStart?.({
      channels: [
        { source: "album", format: "jpeg" },
        { source: "artist", format: "png" },
      ],
    });
    expect(session.snapshot.artworkUrls).toEqual(["blob:image-1", null]);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:image-2");
    expect(revokeObjectURL).not.toHaveBeenCalledWith("blob:image-1");
    session.stop();
  });
});
