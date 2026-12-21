// The per-player audio delay setting (server config entry sync_adjust).
import api from "@/plugins/api";
import type { Player } from "@/plugins/api/interfaces";

export const SYNC_ADJUST_KEY = "sync_adjust";
export const SYNC_ADJUST_MIN = -500;
export const SYNC_ADJUST_MAX = 500;
export const SENDSPIN_DELAY_KEY = "sendspin_static_delay";

/** The key a player's config holds the setting of one of its outputs under. */
export const outputConfigKey = (key: string, protocolId?: string): string =>
  protocolId ? `${protocolId}||protocol||${key}` : key;

export interface AudioDelayConfig {
  key: string;
  min: number;
  max: number;
  steps: readonly number[];
  hint: string;
  requiresCapability: boolean;
}

export interface AudioDelayTarget {
  playerId: string;
  // set when the setting belongs to another output than the player's native one
  protocolId?: string;
  provider: string;
  name: string;
}

/** Positive offset means this player is heard after the reference room. */
export function suggestCalibratedDelay(
  config: AudioDelayConfig,
  currentMs: number,
  measuredOffsetMs: number,
): { value: number; limited: boolean } | undefined {
  if (
    (config.key !== SENDSPIN_DELAY_KEY && config.key !== SYNC_ADJUST_KEY) ||
    !Number.isInteger(currentMs) ||
    !Number.isInteger(measuredOffsetMs) ||
    Math.abs(measuredOffsetMs) > 5000
  )
    return undefined;
  const delta =
    config.key === SENDSPIN_DELAY_KEY ? measuredOffsetMs : -measuredOffsetMs;
  const requested = currentMs + delta;
  const value = Math.min(config.max, Math.max(config.min, requested));
  return { value, limited: value !== requested };
}

const syncAdjustConfig: AudioDelayConfig = {
  key: SYNC_ADJUST_KEY,
  min: SYNC_ADJUST_MIN,
  max: SYNC_ADJUST_MAX,
  steps: [-50, -10, 10, 50],
  hint: "player_select.sync_adjust_hint",
  requiresCapability: false,
};

const sendspinDelayConfig: AudioDelayConfig = {
  key: SENDSPIN_DELAY_KEY,
  min: 0,
  max: 5000,
  steps: [-100, -10, 10, 100],
  hint: "player_select.sync_adjust_sendspin_hint",
  requiresCapability: true,
};

export const getAudioDelayConfig = (
  player: Pick<Player, "provider">,
): AudioDelayConfig | undefined => {
  const domain = api.providers?.[player.provider]?.domain ?? player.provider;
  if (domain === "sendspin") return sendspinDelayConfig;
  if (domain === "airplay" || domain === "squeezelite") return syncAdjustConfig;
  return undefined;
};

/** Return the outputs of a player that own a delay setting.
 *
 * Sendspin over AirPlay uses the AirPlay output's signed sync_adjust. Cast has
 * a separate Sendspin receiver delay, saved on its derived Sendspin output.
 */
export const getAudioDelayTargets = (
  player: Pick<Player, "player_id" | "output_protocols">,
): AudioDelayTarget[] => {
  const targets: AudioDelayTarget[] = [];
  const protocols = player.output_protocols ?? [];
  const byId = new Map(
    protocols.map((item) => [item.output_protocol_id, item]),
  );
  for (const protocol of protocols) {
    // The server only lists the settings of an output that is there. That also
    // leaves out a Sendspin-over-Cast route whose receiver is not enabled.
    if (!protocol.available) continue;
    if (
      protocol.derived_from &&
      (protocol.protocol_domain !== "sendspin" ||
        byId.get(protocol.derived_from)?.protocol_domain !== "chromecast")
    )
      continue;
    if (!getAudioDelayConfig({ provider: protocol.protocol_domain })) continue;
    targets.push({
      playerId: player.player_id,
      protocolId: protocol.is_native ? undefined : protocol.output_protocol_id,
      provider: protocol.protocol_domain,
      name: protocols.length > 1 ? protocol.name : "",
    });
  }
  return targets;
};
