import type { MusicAssistantApi } from "@/plugins/api";
import { PlayerType, type Player } from "@/plugins/api/interfaces";
import type { DisplaySnapshot } from "@/plugins/sendspin-display";
import SendspinDisplayView from "@/views/SendspinDisplayView.vue";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { player } from "../fixtures/player";

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    players: {} as Record<string, Player>,
    playerCommandGroup: vi.fn<MusicAssistantApi["playerCommandGroup"]>(),
    playerCommandUnGroup: vi.fn<MusicAssistantApi["playerCommandUnGroup"]>(),
  },
}));

vi.mock("@/plugins/api", () => ({ api: apiMock, default: apiMock }));

// a session that is connected as the display named "wall"
vi.mock("@/plugins/sendspin-display", () => ({
  SendspinDisplaySession: class {
    constructor(private onChange: (snapshot: DisplaySnapshot) => void) {}
    getCurrentServerTimeUs = () => null;
    stop = () => {};
    async start() {
      this.onChange({
        status: "ready",
        clientId: "wall",
        metadata: null,
        artworkUrls: [null, null],
        error: null,
      });
    }
  },
}));

enableAutoUnmount(afterEach);

async function mountDisplay() {
  const wrapper = mount(SendspinDisplayView, {
    global: { mocks: { $t: (key: string) => key } },
  });
  await flushPromises();
  return wrapper;
}

const display = (overrides: Partial<Player> = {}) =>
  player({
    player_id: "wall",
    type: PlayerType.DISPLAY,
    can_group_with: ["sendspin"],
    ...overrides,
  });

describe("SendspinDisplayView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMock.players = { wall: display() };
  });

  it("offers only players that play audio to follow", async () => {
    for (const type of Object.values(PlayerType)) {
      apiMock.players[type] = player({
        player_id: type,
        name: type,
        type,
        provider: "sendspin",
      });
    }
    const wrapper = await mountDisplay();

    expect(
      wrapper
        .findAll("#display-source option")
        .slice(1)
        .map((option) => option.attributes("value")),
    ).toEqual(
      [PlayerType.GROUP, PlayerType.MULTI_CHANNEL, PlayerType.PLAYER].sort(),
    );
  });

  it.each([
    { follows: "nothing", state: {}, canLeave: false },
    { follows: "a player", state: { synced_to: "kitchen" }, canLeave: true },
    { follows: "a group", state: { active_group: "all" }, canLeave: true },
  ])(
    "offers to leave while it follows $follows",
    async ({ state, canLeave }) => {
      apiMock.players = { wall: display(state) };
      const wrapper = await mountDisplay();
      const leave = wrapper
        .findAll("button")
        .find((button) => button.text() === "sendspin_display.leave")!;

      expect(leave.attributes("disabled") === undefined).toBe(canLeave);
      await leave.trigger("click");
      expect(apiMock.playerCommandUnGroup).toHaveBeenCalledTimes(
        canLeave ? 1 : 0,
      );
    },
  );
});
