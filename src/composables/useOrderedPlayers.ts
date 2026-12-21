import { useUserPreferences } from "@/composables/userPreferences";
import {
  isBuiltinPlayer,
  isPlayerActive,
  playerVisible,
} from "@/helpers/players";
import {
  buildSyncClusters,
  type SyncCluster,
} from "@/helpers/player_sync_clusters";
import { api } from "@/plugins/api";
import { PlaybackState, type Player } from "@/plugins/api/interfaces";
import { store } from "@/plugins/store";
import { computed, type MaybeRefOrGetter, toValue } from "vue";

export const SHOW_GROUPED_PLAYERS_PREFERENCE =
  "playerSelect.showGroupedPlayers";

interface OrderedPlayersOptions {
  allowNeedsSetup?: MaybeRefOrGetter<boolean>;
  allowSources?: boolean;
  selectedPlayerFirst?: MaybeRefOrGetter<boolean>;
  activePlayersFirst?: MaybeRefOrGetter<boolean>;
  includePausedAsActive?: boolean;
  // keep players that can stream in sync with each other next to one another
  groupCapableTogether?: MaybeRefOrGetter<boolean>;
  // player ids left out of the listing (the user's hidden players)
  excludeIds?: MaybeRefOrGetter<readonly string[]>;
}

/**
 * Whether the user lists players that are synced to another player or are a
 * member of an active group player.
 */
export function useShowGroupedPlayers() {
  return useUserPreferences().getPreference<boolean>(
    SHOW_GROUPED_PLAYERS_PREFERENCE,
    false,
  );
}

export function useOrderedPlayers(opts?: OrderedPlayersOptions) {
  const showGroupedPlayers = useShowGroupedPlayers();
  return computed(() => {
    const excluded = new Set(toValue(opts?.excludeIds) ?? []);
    const players = Object.values(api.players).filter(
      (player) =>
        !excluded.has(player.player_id) &&
        playerVisible(
          player,
          showGroupedPlayers.value,
          toValue(opts?.allowNeedsSetup ?? false),
          opts?.allowSources ?? false,
        ),
    );
    const clusters = toValue(opts?.groupCapableTogether ?? false)
      ? buildSyncClusters(players)
      : undefined;
    return players.sort((left, right) =>
      comparePlayers(left, right, opts, clusters),
    );
  });
}

const NAME_COLLATOR = new Intl.Collator(undefined, { sensitivity: "base" });
const compareNames = (left: string, right: string) =>
  NAME_COLLATOR.compare(left, right);

export type PlayerSection = "active" | "idle";

// the priorities below the players kept on top of the list
const PLAYER_SECTION_BY_PRIORITY: Partial<Record<number, PlayerSection>> = {
  2: "active",
  3: "idle",
};

/**
 * Return the section of the ordered players the player is listed in while
 * active players come first: "active" or "idle", or undefined for a player that
 * is listed on top of both and when active players do not come first.
 */
export function getPlayerSection(
  player: Player,
  opts?: OrderedPlayersOptions,
): PlayerSection | undefined {
  if (!toValue(opts?.activePlayersFirst ?? true)) return undefined;
  return PLAYER_SECTION_BY_PRIORITY[getPlayerPriority(player, opts)];
}

function comparePlayers(
  left: Player,
  right: Player,
  opts?: OrderedPlayersOptions,
  clusters?: Map<string, SyncCluster>,
) {
  const priorityDifference =
    getPlayerPriority(left, opts) - getPlayerPriority(right, opts);
  if (priorityDifference !== 0) return priorityDifference;

  if (clusters) {
    const leftCluster = clusters.get(left.player_id);
    const rightCluster = clusters.get(right.player_id);
    if (leftCluster && rightCluster && leftCluster !== rightCluster) {
      const clusterDifference = compareNames(
        leftCluster.label,
        rightCluster.label,
      );
      if (clusterDifference !== 0) return clusterDifference;
    }
  }

  return compareNames(left.name, right.name);
}

function getPlayerPriority(player: Player, opts?: OrderedPlayersOptions) {
  if (
    toValue(opts?.selectedPlayerFirst ?? true) &&
    player.player_id === store.activePlayerId
  ) {
    return 0;
  }
  if (isBuiltinPlayer(player)) return 1;
  if (
    toValue(opts?.activePlayersFirst ?? true) &&
    isPrioritizedActivePlayer(player, opts)
  ) {
    return 2;
  }
  return 3;
}

function isPrioritizedActivePlayer(
  player: Player,
  opts?: OrderedPlayersOptions,
) {
  if (opts?.includePausedAsActive) return isPlayerActive(player);
  return player.playback_state === PlaybackState.PLAYING;
}
