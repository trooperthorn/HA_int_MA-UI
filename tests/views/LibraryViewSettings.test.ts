import LibraryViewSettings from "@/views/settings/LibraryViewSettings.vue";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  setUserPreference: vi.fn(async () => {}),
  preferences: {} as Record<string, unknown>,
  getCoreConfigValue: vi.fn(),
  saveCoreConfig: vi.fn(async () => ({})),
}));

vi.mock("@/plugins/api", () => {
  const api = {
    getCoreConfigValue: mocks.getCoreConfigValue,
    saveCoreConfig: mocks.saveCoreConfig,
  };
  return { api, default: api };
});

vi.mock("@/plugins/auth", () => ({
  authManager: { hasScope: () => true },
}));

vi.mock("@/composables/userPreferences", async () => {
  const { computed } = await import("vue");
  return {
    setUserPreference: mocks.setUserPreference,
    useUserPreferences: () => ({
      getPreference: <T>(key: string, fallback: T) =>
        computed(() => (mocks.preferences[key] as T) ?? fallback),
    }),
  };
});

vi.mock("@/views/settings/SettingsHeaderCard.vue", () => ({
  default: { name: "SettingsHeaderCard", template: "<header />" },
}));

vi.mock("vue-sonner", () => ({ toast: { error: vi.fn() } }));

enableAutoUnmount(afterEach);

function mountPage() {
  return mount(LibraryViewSettings, {
    global: { mocks: { $t: (key: string) => key } },
    attachTo: document.body,
  });
}

describe("LibraryViewSettings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.preferences = {};
    // a server raises for a key it does not have
    mocks.getCoreConfigValue.mockImplementation(
      async (_d: string, key: string) => {
        if (key !== "default_play_action_album_track") throw new Error(key);
        return "play_track";
      },
    );
  });

  it("writes a column, the density and a pane toggle to the preferences", async () => {
    const wrapper = mountPage();
    await flushPromises();

    expect(
      wrapper.find("[data-column='title']").attributes("data-disabled"),
    ).toBeDefined();

    await wrapper.find("[data-column='year']").trigger("click");
    expect(mocks.setUserPreference).toHaveBeenCalledWith(
      "libraryManager.columns",
      { visibility: { year: false } },
    );

    await wrapper.find("[data-density='comfortable']").trigger("click");
    expect(mocks.setUserPreference).toHaveBeenCalledWith(
      "libraryManager.columns",
      { density: "comfortable" },
    );

    await wrapper.find("[data-pane='queue']").trigger("click");
    expect(mocks.setUserPreference).toHaveBeenCalledWith(
      "libraryManager.panes",
      { showQueue: false },
    );

    await wrapper.find("[data-testid='reset-panes']").trigger("click");
    expect(mocks.setUserPreference).toHaveBeenCalledWith(
      "libraryManager.panes",
      {},
    );
  });

  it("shows the queue controller's play setting and saves a change", async () => {
    const wrapper = mountPage();
    await flushPromises();

    const play = wrapper.find("[data-testid='play-action']");
    expect((play.element as HTMLSelectElement).value).toBe("play_track");

    await play.setValue("play_from_here");
    expect(mocks.saveCoreConfig).toHaveBeenCalledWith("player_queues", {
      default_play_action_album_track: "play_from_here",
    });
  });
});
