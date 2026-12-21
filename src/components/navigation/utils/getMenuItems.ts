import { setUserPreference } from "@/composables/userPreferences";
import { liveSourcesAvailable } from "@/helpers/live_sources";
import { api, type CommandOptions } from "@/plugins/api";
import { Scope } from "@/plugins/api/interfaces";
import { authManager } from "@/plugins/auth";
import { store } from "@/plugins/store";
import {
  AudioLines,
  BookAudio,
  Compass,
  Droplet,
  Folder,
  LayoutList,
  MicVocal,
  Monitor,
  PartyPopper,
  Podcast,
  Radio,
  Search,
  Settings,
  Share2,
  Sparkles,
  Waypoints,
} from "@lucide/vue";
import { Component } from "vue";

// one flat navigation section plus settings; the per-media-type pages
// (artists, albums, tracks, playlists, genres) live inside the library
// manager and are no longer menu items
export type MenuGroup = "library" | "system";

export type MenuItemAction = "command-center";

// Sections that can be customized (renamed / label hidden) in menu edit mode.
export type MenuSectionId = MenuGroup | "shortcuts";

export interface MenuItem {
  id: string;
  label: string;
  icon: Component;
  path: string;
  isLibraryNode: boolean;
  group: MenuGroup;
  // User opted out of this item via menu edit mode.
  hidden: boolean;
  action?: MenuItemAction;
}

export interface MenuSectionConfig {
  // Custom (plain text) section label; falls back to the translated default.
  label?: string;
  // Hide the section header row (items remain visible).
  hide_label?: boolean;
}

// Per-user menu customization, stored as a single preference object.
// Visibility is an opt-out list: items are visible by default, so newly
// added menu items (e.g. from a new plugin) show up automatically.
export interface MenuConfig {
  hidden?: string[];
  order?: string[];
  sections?: Partial<Record<MenuSectionId, MenuSectionConfig>>;
}

export interface ResolvedMenuConfig {
  hidden: Set<string>;
  // Full order: contains every known menu item id exactly once.
  order: string[];
  sections: Partial<Record<MenuSectionId, MenuSectionConfig>>;
}

export const MENU_PREFERENCE_KEY = "sidebar.menu";

interface MenuItemDefinition {
  id: string;
  label: string;
  icon: Component;
  path: string;
  isLibraryNode: boolean;
  group: MenuGroup;
  action?: MenuItemAction;
  // Runtime availability (e.g. plugin enabled); unavailable items are never
  // rendered, not even in edit mode.
  available?: () => boolean;
}

// Registry order is the default menu order.
const MENU_ITEM_REGISTRY: MenuItemDefinition[] = [
  {
    id: "librarymanager",
    label: "library_manager.title",
    icon: LayoutList,
    path: "/library",
    isLibraryNode: true,
    group: "library",
  },
  {
    id: "flow",
    label: "flow.title",
    icon: Waypoints,
    path: "/flow",
    isLibraryNode: false,
    group: "library",
  },
  {
    id: "librarymap",
    label: "map.title",
    icon: Share2,
    path: "/map",
    isLibraryNode: false,
    group: "library",
  },
  {
    id: "party",
    label: "party_mode",
    icon: PartyPopper,
    path: "/party",
    isLibraryNode: false,
    group: "library",
    available: () => store.enabledPlugins.has("party"),
  },
  {
    id: "sendspin_display",
    label: "sendspin_display.title",
    icon: Monitor,
    path: "/sendspin-display",
    isLibraryNode: false,
    group: "library",
    available: () => store.enabledPlugins.has("sendspin"),
  },
  {
    id: "radios",
    label: "radios",
    icon: Radio,
    path: "/radios",
    isLibraryNode: true,
    group: "library",
  },
  {
    id: "live_sources",
    label: "live_sources",
    icon: AudioLines,
    path: "/live-sources",
    isLibraryNode: true,
    group: "library",
    available: () =>
      liveSourcesAvailable(store.hasLiveSources, Object.values(api.players)),
  },
  {
    id: "discover",
    label: "discover",
    icon: Compass,
    path: "/discover",
    isLibraryNode: false,
    group: "library",
  },
  {
    id: "search",
    label: "search",
    icon: Search,
    path: "",
    isLibraryNode: false,
    group: "library",
    action: "command-center",
  },
  {
    id: "browse",
    label: "browse",
    icon: Folder,
    path: "/browse",
    isLibraryNode: true,
    group: "library",
  },
  {
    id: "audiobooks",
    label: "audiobooks",
    icon: BookAudio,
    path: "/audiobooks",
    isLibraryNode: true,
    group: "library",
  },
  {
    id: "podcasts",
    label: "podcasts",
    icon: Podcast,
    path: "/podcasts",
    isLibraryNode: true,
    group: "library",
  },
  {
    id: "music_quiz",
    label: "providers.music_quiz.title",
    icon: MicVocal,
    path: "/music-quiz",
    isLibraryNode: false,
    // this fork's flattened sidebar renders only "library" and "system";
    // upstream's "plugins" group is not in MenuGroup here. The role gating
    // below is upstream's and is kept.
    group: "library",
    // the menu opens the host panel, which takes users.invite
    available: () =>
      store.enabledPlugins.has("music_quiz") &&
      authManager.hasScope(Scope.USERS_INVITE),
  },
  {
    id: "ai_radio",
    label: "providers.ai_radio.title",
    icon: Sparkles,
    path: "/ai-radio",
    isLibraryNode: false,
    // see the note on music_quiz above: fork group, upstream gating
    group: "library",
    available: () => store.enabledPlugins.has("ai_radio"),
  },
  {
    id: "milkdrop_visualizer",
    label: "visualizer.title",
    icon: Droplet,
    path: "/visualizer",
    isLibraryNode: false,
    group: "library",
    available: () => store.enabledPlugins.has("milkdrop_visualizer"),
  },
  {
    id: "settings",
    label: "settings.settings",
    icon: Settings,
    path: "/settings",
    isLibraryNode: true,
    group: "system",
  },
];

export const DEFAULT_MENU_ITEMS = MENU_ITEM_REGISTRY.map((def) => def.id);

/**
 * All menu items in the user's order, with per-item state resolved.
 * Runtime-unavailable items (plugin not enabled) are excluded entirely;
 * user-hidden items are included with `hidden: true` so edit mode can
 * offer them back.
 */
export const getMenuItems = function (): MenuItem[] {
  const { hidden, order } = resolveMenuConfig();
  const definitions = new Map(MENU_ITEM_REGISTRY.map((def) => [def.id, def]));
  const items: MenuItem[] = [];
  for (const id of order) {
    const def = definitions.get(id);
    if (!def) continue;
    if (def.available && !def.available()) continue;
    items.push({
      id: def.id,
      label: def.label,
      icon: def.icon,
      path: def.path,
      isLibraryNode: def.isLibraryNode,
      group: def.group,
      hidden: hidden.has(id),
      action: def.action,
    });
  }
  return items;
};

/**
 * The effective menu configuration for the current user, read from the
 * `sidebar.menu` preference; everything visible in the default order when
 * the user never customized the menu.
 */
export function resolveMenuConfig(): ResolvedMenuConfig {
  const knownIds = DEFAULT_MENU_ITEMS;
  const pref = store.currentUser?.preferences?.[MENU_PREFERENCE_KEY] as
    MenuConfig | undefined;
  if (pref && typeof pref === "object") {
    const known = new Set(knownIds);
    const hidden = new Set(
      (Array.isArray(pref.hidden) ? pref.hidden : []).filter((id) =>
        known.has(id),
      ),
    );
    const order = mergeOrder(
      Array.isArray(pref.order) ? pref.order : [],
      knownIds,
    );
    const sections =
      pref.sections && typeof pref.sections === "object" ? pref.sections : {};
    return { hidden, order, sections };
  }
  return { hidden: new Set(), order: [...knownIds], sections: {} };
}

/** Resolved config for a single section. */
export function getMenuSectionConfig(
  section: MenuSectionId,
): MenuSectionConfig {
  return resolveMenuConfig().sections[section] ?? {};
}

/** Hide or unhide a single menu item. Says whether the server took it. */
export async function setMenuItemHidden(
  id: string,
  hidden: boolean,
  options?: CommandOptions,
): Promise<boolean> {
  const cfg = resolveMenuConfig();
  if (hidden) cfg.hidden.add(id);
  else cfg.hidden.delete(id);
  return await writeMenuConfig(cfg, options);
}

/**
 * Reorder a subset of menu items (typically one section's rendered items).
 * The given ids are rearranged within the positions they already occupy in
 * the full order; all other items keep their exact slots.
 */
export async function setMenuItemsOrder(orderedIds: string[]): Promise<void> {
  const cfg = resolveMenuConfig();
  const moving = new Set(orderedIds);
  if (moving.size !== orderedIds.length) return;
  const queue = [...orderedIds];
  const nextOrder = cfg.order.map((id) =>
    moving.has(id) ? queue.shift()! : id,
  );
  // Every given id must already exist in the full order.
  if (queue.length > 0) return;
  cfg.order = nextOrder;
  await writeMenuConfig(cfg);
}

/** Merge a partial section config (custom label / hidden label) and persist. */
export async function updateMenuSectionConfig(
  section: MenuSectionId,
  patch: MenuSectionConfig,
): Promise<void> {
  const cfg = resolveMenuConfig();
  const merged: MenuSectionConfig = { ...cfg.sections[section], ...patch };
  const clean: MenuSectionConfig = {};
  const label = merged.label?.trim();
  if (label) clean.label = label;
  if (merged.hide_label) clean.hide_label = true;
  const sections = { ...cfg.sections };
  if (Object.keys(clean).length > 0) sections[section] = clean;
  else delete sections[section];
  cfg.sections = sections;
  await writeMenuConfig(cfg);
}

async function writeMenuConfig(
  cfg: ResolvedMenuConfig,
  options?: CommandOptions,
): Promise<boolean> {
  const pref: MenuConfig = {
    hidden: [...cfg.hidden],
    order: cfg.order,
    sections: cfg.sections,
  };
  return await setUserPreference(MENU_PREFERENCE_KEY, pref, options);
}

/**
 * Merge the user's saved order with the known ids: drop stale ids, then give
 * every id the user hasn't ordered yet (newly added menu items) its default
 * position — right after its nearest preceding default sibling.
 */
function mergeOrder(userOrder: string[], knownIds: string[]): string[] {
  const known = new Set(knownIds);
  const order = userOrder.filter(
    (id, index) => known.has(id) && userOrder.indexOf(id) === index,
  );
  for (let i = 0; i < knownIds.length; i++) {
    const id = knownIds[i];
    if (order.includes(id)) continue;
    let insertAt = 0;
    for (let j = i - 1; j >= 0; j--) {
      const prevIndex = order.indexOf(knownIds[j]);
      if (prevIndex >= 0) {
        insertAt = prevIndex + 1;
        break;
      }
    }
    order.splice(insertAt, 0, id);
  }
  return order;
}
