// A controller-only client: the role subset and setAvailable come from the
// fork's patch of @sendspin/sendspin-js; leaveGroup and the command checks are
// the SDK's own and are exercised here through that patched client.
import { afterEach, describe, expect, it, vi } from "vitest";
import { sendspinCoreHarness } from "../fixtures/sendspinCore";

function setupController() {
  const harness = sendspinCoreHarness({ supportedRoles: ["controller@v1"] });
  const hello = harness.hello();
  harness.activate(["controller@v1"]);
  return { ...harness, hello };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("patched Sendspin controller contract", () => {
  it("advertises a controller without a player and reports availability", () => {
    const { core, send, sent, hello } = setupController();
    expect(hello.payload.supported_roles).toEqual(["controller@v1"]);
    expect(hello.payload).not.toHaveProperty("player@v1_support");
    // Not a player: available at once, without waiting for clock sync.
    expect(sent("client/state")[0].payload).toEqual({ available: true });

    core.setAvailable(false);
    expect(send.mock.lastCall?.[0]).toEqual({
      type: "client/state",
      payload: { available: false },
    });
    core.setAvailable(true);
    expect(send.mock.lastCall?.[0]).toEqual({
      type: "client/state",
      payload: { available: true },
    });
    core.leaveGroup();
    expect(send.mock.lastCall?.[0]).toEqual({
      type: "client/leave",
      payload: {},
    });
  });

  it("sends only advertised commands and keeps a seek within the server range", () => {
    const { core, send, receive } = setupController();
    expect(() => core.sendCommand("play", undefined)).toThrow(
      /before the server reports/,
    );
    receive("server/state", {
      controller: {
        supported_commands: ["seek", "seek_relative", "switch"],
        seek_max_ms: 180000,
      },
    });
    core.sendCommand("seek", { position_ms: 90000 });
    expect(send.mock.lastCall?.[0]).toEqual({
      type: "client/command",
      payload: { controller: { command: "seek", position_ms: 90000 } },
    });
    // 6.1.0 clamps to seek_max_ms and rounds, where the 5.0.0 patch threw.
    core.sendCommand("seek", { position_ms: 180001 });
    expect(send.mock.lastCall?.[0].payload.controller.position_ms).toBe(180000);
    core.sendCommand("seek_relative", { offset_ms: 1.5 });
    expect(send.mock.lastCall?.[0].payload.controller.offset_ms).toBe(2);
    expect(() => core.sendCommand("seek", { position_ms: Number.NaN })).toThrow(
      RangeError,
    );
    expect(() =>
      core.sendCommand("seek_relative", { offset_ms: Infinity }),
    ).toThrow(RangeError);
    core.sendCommand("switch", undefined);
    expect(send.mock.lastCall?.[0]).toEqual({
      type: "client/command",
      payload: { controller: { command: "switch" } },
    });
    expect(() => core.sendCommand("play", undefined)).toThrow(/not supported/);
  });
});
