import { useSettingsPlayerList } from "@/composables/settings/players/useSettingsPlayerList";
import type { MusicAssistantApi } from "@/plugins/api";
import type { Player } from "@/plugins/api/interfaces";
import { flushPromises } from "@vue/test-utils";
import { describe, expect, it, vi } from "vitest";
import { effectScope } from "vue";
import { player } from "../../../fixtures/player";
import { playerConfig } from "../../../fixtures/playerConfig";

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    players: {} as Record<string, Player>,
    getPlayerConfigs: vi.fn<MusicAssistantApi["getPlayerConfigs"]>(),
    subscribe_multi: vi.fn(() => () => {}),
  },
}));

vi.mock("@/plugins/api", () => ({ api: apiMock, default: apiMock }));

vi.mock("@/composables/userPreferences", async () => {
  const { ref } = await import("vue");
  return {
    useUserPreferences: () => ({
      getPreference: (_key: string, fallback: unknown) => ref(fallback),
      setPreference: vi.fn(),
    }),
  };
});

describe("useSettingsPlayerList", () => {
  it("lists a Sendspin speaker with the household's players, the browser players last", async () => {
    const entry = (player_id: string, provider: string, isPrivate = false) => {
      apiMock.players[player_id] = player({
        player_id,
        provider,
        private: isPrivate,
      });
      return playerConfig({ player_id, provider, name: player_id });
    };
    apiMock.getPlayerConfigs.mockResolvedValue([
      entry("Browser", "sendspin", true),
      entry("Kitchen", "sendspin"),
      entry("Study", "sonos--1"),
    ]);

    const scope = effectScope();
    const { filteredPlayers } = scope.run(() => useSettingsPlayerList())!;
    await flushPromises();

    expect(filteredPlayers.value.map((config) => config.player_id)).toEqual([
      "Kitchen",
      "Study",
      "Browser",
    ]);
    scope.stop();
  });
});
