import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MicVocal } from "@lucide/vue";

const { apiMock, storeMock, mockSetUserPreference } = vi.hoisted(() => ({
  apiMock: { supportsAIRadioPlaybackScopes: true },
  storeMock: {
    currentUser: null as { preferences?: Record<string, unknown> } | null,
    enabledPlugins: new Set<string>(),
    libraryAudiobooksCount: 1,
    libraryPodcastsCount: 1,
  },
  mockSetUserPreference: vi.fn(),
}));

vi.mock("@/plugins/store", () => ({
  store: storeMock,
}));

vi.mock("@/plugins/api", () => ({
  api: apiMock,
}));

vi.mock("@/composables/userPreferences", () => ({
  setUserPreference: mockSetUserPreference,
}));

// signed in as a member unless a test says otherwise
vi.mock("@/plugins/auth", async () => {
  const { BUILTIN_ROLE_SCOPES, scopeChecker } =
    await import("../../fixtures/scopes");
  return {
    authManager: { hasScope: vi.fn(scopeChecker(BUILTIN_ROLE_SCOPES.user)) },
  };
});

import { authManager } from "@/plugins/auth";
import { BUILTIN_ROLE_SCOPES, scopeChecker } from "../../fixtures/scopes";

import {
  DEFAULT_MENU_ITEMS,
  getMenuItems,
  MENU_PREFERENCE_KEY,
  resolveMenuConfig,
  setMenuItemHidden,
  setMenuItemsOrder,
  updateMenuSectionConfig,
  type MenuConfig,
} from "@/components/navigation/utils/getMenuItems";

function getPaths() {
  return getMenuItems()
    .filter((item) => !item.hidden)
    .map((item) => item.path);
}

const english = JSON.parse(
  readFileSync("src/translations/en.json", "utf8"),
) as Record<string, unknown>;

describe("menu labels", () => {
  // called without arguments, a "{title}" text renders as nothing
  it("are English texts that need no arguments", () => {
    for (const { id, label } of getMenuItems()) {
      const text = label
        .split(".")
        .reduce<unknown>(
          (node, key) => (node as Record<string, unknown> | undefined)?.[key],
          english,
        );
      expect(text, `${id}: ${label}`).toMatch(/^[^{}]+$/);
    }
  });
});

function getIds() {
  return getMenuItems().map((item) => item.id);
}

function setPreferences(preferences: Record<string, unknown>) {
  storeMock.currentUser = { preferences };
}

function lastWrittenConfig(): MenuConfig {
  const call = mockSetUserPreference.mock.calls.at(-1);
  expect(call?.[0]).toBe(MENU_PREFERENCE_KEY);
  return call?.[1] as MenuConfig;
}

describe("getMenuItems (sidebar.menu preference)", () => {
  beforeEach(() => {
    mockSetUserPreference.mockReset();
    mockSetUserPreference.mockImplementation(
      async (key: string, value: unknown) => {
        // emulate the optimistic local update of setUserPreference
        if (storeMock.currentUser) {
          storeMock.currentUser.preferences = {
            ...storeMock.currentUser.preferences,
            [key]: value,
          };
        }
      },
    );
    storeMock.enabledPlugins = new Set<string>();
    storeMock.libraryAudiobooksCount = 1;
    storeMock.libraryPodcastsCount = 1;
    storeMock.currentUser = { preferences: {} };
    apiMock.supportsAIRadioPlaybackScopes = true;
    vi.mocked(authManager.hasScope).mockImplementation(
      scopeChecker(BUILTIN_ROLE_SCOPES.user),
    );
  });

  it("shows everything in default order for users without any customization", () => {
    storeMock.enabledPlugins = new Set([
      "party",
      "sendspin",
      "music_quiz",
      "ai_radio",
      "milkdrop_visualizer",
    ]);

    expect(getIds()).toEqual(DEFAULT_MENU_ITEMS);
    expect(getMenuItems().filter((item) => item.hidden)).toEqual([]);
    expect(getMenuItems().find((item) => item.id === "music_quiz")?.icon).toBe(
      MicVocal,
    );
  });

  it("lists one flat section in the fixed order, settings apart", () => {
    storeMock.enabledPlugins = new Set([
      "party",
      "sendspin",
      "music_quiz",
      "ai_radio",
      "milkdrop_visualizer",
    ]);

    const items = getMenuItems();
    expect(items.map((item) => item.id).slice(0, 9)).toEqual([
      "librarymanager",
      "flow",
      "librarymap",
      "party",
      "sendspin_display",
      "radios",
      "discover",
      "search",
      "browse",
    ]);
    expect(
      items.filter((item) => item.group === "system").map((item) => item.id),
    ).toEqual(["settings"]);
    expect(
      items.every((item) => item.group !== "system" || item.id === "settings"),
    ).toBe(true);
  });

  it("no longer offers the per-media-type library pages", () => {
    for (const path of [
      "/artists",
      "/albums",
      "/tracks",
      "/playlists",
      "/genres",
    ]) {
      expect(getPaths()).not.toContain(path);
    }
    // a saved order or hidden list from before the change is ignored for them
    setPreferences({
      [MENU_PREFERENCE_KEY]: {
        hidden: ["artists"],
        order: ["albums", "genres"],
      },
    });
    expect(resolveMenuConfig().hidden.size).toBe(0);
    expect(resolveMenuConfig().order).toEqual(DEFAULT_MENU_ITEMS);
  });

  it("ignores the retired menu_items whitelist preferences", () => {
    // preferences written by pre-edit-mode frontends have no effect anymore
    setPreferences({
      menu_items: ["discover"],
      menu_items_seen: ["discover", "search", "browse"],
    });

    expect(getPaths()).toContain("/browse");
    expect(getPaths()).toContain("/library");
    expect(getPaths()).toContain("/settings");
  });

  it("hides opted-out items but keeps them listed for edit mode", () => {
    setPreferences({
      [MENU_PREFERENCE_KEY]: { hidden: ["podcasts", "radios"] },
    });

    expect(getPaths()).not.toContain("/podcasts");
    expect(getPaths()).not.toContain("/radios");
    const podcasts = getMenuItems().find((item) => item.id === "podcasts");
    expect(podcasts?.hidden).toBe(true);
  });

  it("applies the saved order", () => {
    setPreferences({
      [MENU_PREFERENCE_KEY]: {
        order: [
          "search",
          "discover",
          ...DEFAULT_MENU_ITEMS.filter(
            (id) => id !== "search" && id !== "discover",
          ),
        ],
      },
    });

    expect(getIds().slice(0, 2)).toEqual(["search", "discover"]);
  });

  it("slots newly added items at their default relative position", () => {
    storeMock.enabledPlugins = new Set(["music_quiz", "party"]);
    setPreferences({
      [MENU_PREFERENCE_KEY]: {
        // saved before music_quiz existed; party was moved to the top
        order: DEFAULT_MENU_ITEMS.filter((id) => id !== "music_quiz").sort(
          (a, b) => (a === "party" ? -1 : b === "party" ? 1 : 0),
        ),
      },
    });

    const order = resolveMenuConfig().order;
    // music_quiz follows its default predecessor (podcasts), wherever that is
    expect(order.indexOf("music_quiz")).toBe(order.indexOf("podcasts") + 1);
  });

  it("drops stale ids from hidden and order", () => {
    setPreferences({
      [MENU_PREFERENCE_KEY]: {
        hidden: ["bogus", "radios"],
        order: ["bogus", ...DEFAULT_MENU_ITEMS],
      },
    });

    const cfg = resolveMenuConfig();
    expect(cfg.hidden.has("bogus")).toBe(false);
    expect(cfg.order).toEqual(DEFAULT_MENU_ITEMS);
  });

  it("excludes plugin items entirely when the plugin is unavailable", () => {
    setPreferences({ [MENU_PREFERENCE_KEY]: {} });

    expect(getIds()).not.toContain("party");
    expect(getIds()).not.toContain("music_quiz");
  });

  it("leaves out the Music Quiz for a role that may not host one", () => {
    vi.mocked(authManager.hasScope).mockImplementation(
      scopeChecker(BUILTIN_ROLE_SCOPES.guest),
    );
    storeMock.enabledPlugins = new Set(["music_quiz"]);

    expect(getIds()).not.toContain("music_quiz");
  });

  it("leaves out AI Radio for a member on API schema 74, where only admins play it", () => {
    apiMock.supportsAIRadioPlaybackScopes = false;
    storeMock.enabledPlugins = new Set(["ai_radio"]);

    expect(getIds()).not.toContain("ai_radio");
  });

  it.each([
    {
      role: "a member",
      scopes: BUILTIN_ROLE_SCOPES.user,
      schema: 75,
      playbackScopes: true,
    },
    {
      role: "an admin",
      scopes: BUILTIN_ROLE_SCOPES.admin,
      schema: 74,
      playbackScopes: false,
    },
  ])(
    "offers AI Radio to $role on API schema $schema",
    ({ scopes, playbackScopes }) => {
      vi.mocked(authManager.hasScope).mockImplementation(scopeChecker(scopes));
      apiMock.supportsAIRadioPlaybackScopes = playbackScopes;
      storeMock.enabledPlugins = new Set(["ai_radio"]);

      expect(getIds()).toContain("ai_radio");
    },
  );

  it("hides items", async () => {
    await setMenuItemHidden("radios", true);

    const written = lastWrittenConfig();
    expect(written.hidden).toEqual(["radios"]);
    expect(written.order).toEqual(DEFAULT_MENU_ITEMS);
  });

  it("unhides items", async () => {
    setPreferences({
      [MENU_PREFERENCE_KEY]: { hidden: ["radios"] },
    });

    await setMenuItemHidden("radios", false);

    expect(lastWrittenConfig().hidden).toEqual([]);
  });

  it("reorders a subset within its existing slots", async () => {
    setPreferences({ [MENU_PREFERENCE_KEY]: {} });

    // swap discover and search; everything else keeps its position
    await setMenuItemsOrder(["search", "discover"]);

    const written = lastWrittenConfig();
    const expected = [...DEFAULT_MENU_ITEMS];
    const discoverIndex = expected.indexOf("discover");
    const searchIndex = expected.indexOf("search");
    expected[discoverIndex] = "search";
    expected[searchIndex] = "discover";
    expect(written.order).toEqual(expected);
  });

  it("merges section config updates", async () => {
    setPreferences({
      [MENU_PREFERENCE_KEY]: {
        sections: { library: { label: "My Music" } },
      },
    });

    await updateMenuSectionConfig("library", { hide_label: true });

    expect(lastWrittenConfig().sections?.library).toEqual({
      label: "My Music",
      hide_label: true,
    });
  });

  it("clears a section config when reset to defaults", async () => {
    setPreferences({
      [MENU_PREFERENCE_KEY]: {
        sections: { library: { label: "My Music" } },
      },
    });

    await updateMenuSectionConfig("library", { label: undefined });

    expect(lastWrittenConfig().sections?.library).toBeUndefined();
  });
});
