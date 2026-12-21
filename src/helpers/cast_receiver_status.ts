import type { Player } from "@/plugins/api/interfaces";

export type CastReceiverState =
  "connecting" | "connected" | "playing" | "stopped" | "error" | "disconnected";

export type CastReceiverFailure =
  | "device_unavailable"
  | "launch_timeout"
  | "launch_failed"
  | "receiver_error"
  | "audio_unsupported";

const receiverStates = new Set<CastReceiverState>([
  "connecting",
  "connected",
  "playing",
  "stopped",
  "error",
  "disconnected",
]);
const receiverFailures = new Set<CastReceiverFailure>([
  "device_unavailable",
  "launch_timeout",
  "launch_failed",
  "receiver_error",
  "audio_unsupported",
]);

/** The receiver state is an attribute of the player its Cast output belongs to. */
type CastPlayer = Pick<Player, "extra_attributes">;

export function getCastReceiverState(
  player: CastPlayer,
): CastReceiverState | undefined {
  const state = player.extra_attributes?.sendspin_cast_state;
  return receiverStates.has(state as CastReceiverState)
    ? (state as CastReceiverState)
    : undefined;
}

export function getCastReceiverFailure(
  player: CastPlayer,
): CastReceiverFailure | undefined {
  if (player.extra_attributes?.sendspin_cast_state !== "error")
    return undefined;
  const reason = player.extra_attributes.sendspin_cast_failure;
  return receiverFailures.has(reason as CastReceiverFailure)
    ? (reason as CastReceiverFailure)
    : undefined;
}
