import {
  getCastReceiverFailure,
  getCastReceiverState,
} from "@/helpers/cast_receiver_status";
import { describe, expect, it } from "vitest";

describe("Cast receiver status", () => {
  it("waits for an actual Cast receiver state", () => {
    expect(getCastReceiverState({ extra_attributes: {} })).toBeUndefined();
    expect(
      getCastReceiverState({ extra_attributes: { sendspin_cast_state: "x" } }),
    ).toBeUndefined();
  });

  it("uses the state the server publishes on the player itself", () => {
    expect(
      getCastReceiverState({
        extra_attributes: { sendspin_cast_state: "connecting" },
      }),
    ).toBe("connecting");
  });

  it("uses only allowlisted failure reasons while in error state", () => {
    const failure = (state: string, reason: string) =>
      getCastReceiverFailure({
        extra_attributes: {
          sendspin_cast_state: state,
          sendspin_cast_failure: reason,
        },
      });
    expect(failure("error", "launch_timeout")).toBe("launch_timeout");
    expect(failure("error", "private receiver diagnostic")).toBeUndefined();
    expect(failure("connected", "launch_failed")).toBeUndefined();
  });
});
