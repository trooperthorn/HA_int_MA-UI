// The player wire the server side depends on. In @sendspin/sendspin-js 6.1.0
// all of this is the SDK's own behaviour; the fork's patch must leave it as it
// is for a client that does not choose its roles.
import { afterEach, describe, expect, it, vi } from "vitest";
import { sendspinCoreHarness } from "../fixtures/sendspinCore";

afterEach(() => vi.useRealTimers());

describe("Sendspin player wire with the fork's patch", () => {
  it("advertises all three roles and a player support object by default", () => {
    const { hello } = sendspinCoreHarness({ codecs: ["flac", "pcm"] });
    const payload = hello().payload;
    expect(payload.supported_roles).toEqual([
      "player@v1",
      "controller@v1",
      "metadata@v1",
    ]);
    expect(
      payload["player@v1_support"].supported_formats.length,
    ).toBeGreaterThan(0);
    expect(payload["player@v1_support"].buffer_capacity).toBeGreaterThan(0);
    expect(payload["player@v1_support"]).not.toHaveProperty(
      "supported_commands",
    );
  });

  it("sends only advertised preferred formats and clears the preference", () => {
    const { core, send, activate, syncClock } = sendspinCoreHarness({
      codecs: ["flac", "pcm"],
    });
    const flac = core.supportedFormats.find((f) => f.codec === "flac")!;
    const pcm = core.supportedFormats.find((f) => f.codec === "pcm")!;
    core.setPreferredFormat(flac);
    activate(["player@v1"]);
    syncClock();
    expect(send.mock.lastCall?.[0].payload.player.format).toEqual(flac);
    core.setPreferredFormat(pcm);
    expect(send.mock.lastCall?.[0].payload.player.format).toEqual(pcm);
    core.setPreferredFormat(null);
    expect(send.mock.lastCall?.[0].payload.player).not.toHaveProperty("format");
    expect(send.mock.lastCall?.[0].payload.player).toMatchObject({
      output_delay_ms: expect.any(Number),
      required_lead_time_ms: expect.any(Number),
      min_buffer_ms: expect.any(Number),
      supported_commands: ["volume", "mute", "set_output_delay"],
    });
    expect(() =>
      core.setPreferredFormat({
        codec: "opus",
        sample_rate: 48000,
        channels: 2,
        bit_depth: 16,
      }),
    ).toThrow(RangeError);
  });

  it("offers player output only after a successful clock-sync burst", () => {
    const { core, activate, sent, syncClock } = sendspinCoreHarness();
    activate(["player@v1"]);
    // 6.1.0 holds the first client/state back instead of sending
    // available: false, and setAvailable does not bypass that.
    core.setAvailable(false);
    core.setAvailable(true);
    expect(sent("client/state")).toHaveLength(0);
    syncClock();
    expect(sent("client/state")).toHaveLength(1);
    expect(sent("client/state")[0].payload.available).toBe(true);
    expect(sent("client/state")[0].payload.player).toHaveProperty(
      "supported_commands",
    );
  });

  it("keeps inactive roles out of state and clears revoked role output", () => {
    const states: Array<{ isPlaying: boolean; serverState: object }> = [];
    const { activate, receive, sent, syncClock } = sendspinCoreHarness({
      onStateChange: (state) => states.push(state),
    });
    activate(["controller@v1", "metadata@v1"]);
    expect(sent("client/state").at(-1)).toEqual({
      type: "client/state",
      payload: { available: true },
    });
    syncClock();
    activate(["player@v1", "metadata@v1", "controller@v1"]);
    expect(sent("client/state").at(-1).payload.player).toHaveProperty(
      "supported_commands",
    );
    receive("stream/start", {
      player: { codec: "pcm", sample_rate: 48000, channels: 2, bit_depth: 16 },
    });
    expect(states.at(-1)?.isPlaying).toBe(true);
    const metadata = { timestamp: 0, title: "Old title" };
    const controller = { supported_commands: ["play"] };
    receive("server/state", { metadata, controller });
    expect(states.at(-1)?.serverState).toEqual({ metadata, controller });

    activate(["controller@v1"]);
    expect(states.at(-1)?.serverState).toEqual({ controller });
    expect(states.at(-1)?.isPlaying).toBe(false);
    expect(sent("client/state").at(-1)).toEqual({
      type: "client/state",
      payload: { available: true },
    });
    activate(["controller@v1", "player@v1"]);
    expect(sent("client/state").at(-1).payload.player).toHaveProperty(
      "supported_commands",
    );
  });

  it("reports output delay and acknowledges server changes", () => {
    const { activate, receive, send, sent, syncClock } = sendspinCoreHarness({
      syncDelay: 250,
    });
    activate(["player@v1"]);
    syncClock();
    const first = sent("client/state")[0];
    expect(first.payload.player).toMatchObject({
      output_delay_ms: 250,
      supported_commands: ["volume", "mute", "set_output_delay"],
    });
    expect(first.payload.player).not.toHaveProperty("static_delay_ms");

    receive("server/command", {
      player: { command: "set_output_delay", output_delay_ms: 300 },
    });
    expect(send.mock.lastCall?.[0]).toMatchObject({
      type: "client/state",
      payload: { player: { output_delay_ms: 300 } },
    });

    // The pre-rename command, which the 5.0.0 patch accepted, is not in 6.1.0.
    const before = sent("client/state").length;
    receive("server/command", {
      player: { command: "set_static_delay", static_delay_ms: 200 },
    });
    expect(sent("client/state")).toHaveLength(before);
  });
});
