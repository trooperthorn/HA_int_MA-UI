// Scheduled metadata is the SDK's own in @sendspin/sendspin-js 6.1.0. These
// run it on a metadata-only client, which exists through the fork's patch and
// is what the browser display uses.
import { afterEach, describe, expect, it, vi } from "vitest";
import { sendspinCoreHarness } from "../fixtures/sendspinCore";

function setupMetadataClient() {
  const states: Array<{
    serverState: {
      metadata?: {
        timestamp?: number;
        title?: string | null;
        progress?: unknown;
      };
    };
  }> = [];
  const harness = sendspinCoreHarness({
    supportedRoles: ["metadata@v1"],
    onStateChange: (state) => states.push(state),
  });
  expect(harness.hello().payload.supported_roles).toEqual(["metadata@v1"]);
  harness.activate(["metadata@v1"]);
  harness.syncClock();
  return { ...harness, states };
}

const progress = {
  track_progress: 1,
  track_duration: 30,
  playback_speed: 1000,
};

afterEach(() => vi.useRealTimers());

describe("scheduled Sendspin metadata", () => {
  it("holds metadata until the clock syncs, without a player role", () => {
    const states: Array<{ serverState: { metadata?: { title?: string } } }> =
      [];
    const { activate, receive, sent, syncClock } = sendspinCoreHarness({
      supportedRoles: ["metadata@v1"],
      onStateChange: (state) => states.push(state),
    });
    activate(["metadata@v1"]);
    expect(sent("client/state")[0].payload).toEqual({ available: true });
    receive("server/state", { metadata: { timestamp: 0, title: "Early" } });
    expect(states.at(-1)?.serverState.metadata).toBeUndefined();
    syncClock();
    expect(states.at(-1)?.serverState.metadata?.title).toBe("Early");
  });

  it("applies only the newest future track at its audible timestamp", () => {
    const { core, receive, states } = setupMetadataClient();
    const now = core.getCurrentServerTimeUs();
    receive("server/state", {
      metadata: { timestamp: now, title: "Current", progress },
    });
    receive("server/state", {
      metadata: { timestamp: now + 100_000, title: "Discarded" },
    });
    receive("server/state", {
      metadata: { timestamp: now + 150_000, title: "Next" },
    });
    expect(states.at(-1)?.serverState.metadata?.title).toBe("Current");
    vi.advanceTimersByTime(100);
    expect(states.at(-1)?.serverState.metadata?.title).toBe("Current");
    vi.advanceTimersByTime(50);
    expect(states.at(-1)?.serverState.metadata).toEqual({
      timestamp: now + 150_000,
      title: "Next",
    });
  });

  it("clears an omitted progress value and cancels pending metadata on revocation", () => {
    const { core, activate, receive, states } = setupMetadataClient();
    const now = core.getCurrentServerTimeUs();
    receive("server/state", {
      metadata: { timestamp: now, title: "Playing", progress },
    });
    receive("server/state", {
      metadata: { timestamp: now + 100_000, title: "Future" },
    });
    activate([]);
    vi.advanceTimersByTime(150);
    expect(states.at(-1)?.serverState.metadata).toBeUndefined();

    activate(["metadata@v1"]);
    receive("server/state", {
      metadata: { timestamp: core.getCurrentServerTimeUs(), title: "Paused" },
    });
    expect(states.at(-1)?.serverState.metadata?.title).toBe("Paused");
    expect(states.at(-1)?.serverState.metadata).not.toHaveProperty("progress");
  });

  it("drops a pending update when the transport closes", () => {
    const { core, receive, closeTransport, states } = setupMetadataClient();
    const now = core.getCurrentServerTimeUs();
    receive("server/state", { metadata: { timestamp: now, title: "Current" } });
    receive("server/state", {
      metadata: { timestamp: now + 100_000, title: "Future" },
    });
    closeTransport();
    vi.advanceTimersByTime(150);
    expect(states.at(-1)?.serverState.metadata).toBeUndefined();
    expect(states.some((s) => s.serverState.metadata?.title === "Future")).toBe(
      false,
    );
  });
});
