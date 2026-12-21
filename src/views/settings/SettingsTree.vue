<template>
  <nav
    ref="treeRef"
    class="settings-tree"
    role="tree"
    tabindex="0"
    :aria-label="$t('settings.settings')"
    @keydown="onKeydown"
  >
    <div
      v-for="row in visibleRows"
      :id="`settings-tree-${row.node.id}`"
      :key="row.node.id"
      role="treeitem"
      class="settings-tree__row"
      :class="{
        'settings-tree__row--active': row.node.id === activeId,
        'settings-tree__row--focused': row.node.id === focusedId,
        'settings-tree__row--section': row.depth === 0,
      }"
      :style="{ paddingLeft: `${10 + row.depth * 16}px` }"
      :aria-expanded="row.node.children ? row.expanded : undefined"
      :aria-selected="row.node.id === activeId"
      :aria-level="row.depth + 1"
      :data-node="row.node.id"
      @click="onRowClick(row.node)"
    >
      <button
        v-if="row.node.children"
        type="button"
        class="settings-tree__chevron"
        tabindex="-1"
        :aria-label="row.expanded ? $t('collapse') : $t('expand')"
        @click.stop="toggle(row.node)"
      >
        <ChevronDown v-if="row.expanded" :size="12" />
        <ChevronRight v-else :size="12" />
      </button>
      <span v-else class="settings-tree__chevron"></span>
      <!-- fixed-size box, so every label starts at the same place -->
      <span class="settings-tree__icon">
        <ProviderIcon
          v-if="row.node.providerDomain"
          :domain="row.node.providerDomain"
          :size="14"
        />
        <component :is="row.node.icon" v-else-if="row.node.icon" :size="14" />
      </span>
      <span class="settings-tree__label">{{ row.node.label }}</span>
    </div>
  </nav>
</template>

<script setup lang="ts">
import ProviderIcon from "@/components/ProviderIcon.vue";
import { embeddedProviderDomain } from "@/helpers/provider_domain";
import { providerListType } from "@/helpers/settings_pages";
import {
  availableSettingsSections,
  isSettingsDialog,
  providerListName,
  providerOwnPage,
  routeSettingsPage,
  sectionPages,
  type SettingsMenuPage,
} from "@/helpers/settings_sections";
import { api, ConnectionState } from "@/plugins/api";
import {
  ProviderType,
  type CoreConfig,
  type ProviderConfig,
  Scope,
} from "@/plugins/api/interfaces";
import { authManager } from "@/plugins/auth";
import { eventbus, type SetupFlowDialogEvent } from "@/plugins/eventbus";
import {
  AudioWaveform,
  ChevronDown,
  ChevronRight,
  Cog,
  Copy,
  Database,
  Globe,
  Keyboard,
  LayoutList,
  ListMusic,
  ListOrdered,
  Music,
  Speaker,
  Tag,
  Waypoints,
} from "@lucide/vue";
import { computed, onMounted, ref, watch, type Component } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute, useRouter, type RouteLocationRaw } from "vue-router";

export interface SettingsTreeNode {
  id: string;
  label: string;
  icon?: Component;
  providerDomain?: string;
  // a node opens a page, or the dialog of a section that has no page
  route?: RouteLocationRaw;
  dialog?: SetupFlowDialogEvent;
  children?: SettingsTreeNode[];
}

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const hasScope = (scope: Scope) => authManager.hasScope(scope);
// upstream's helpers/settings_sections.ts carries the sections of the settings
// overview and the pages below them; the tree shows the same menu
const sections = computed(() => availableSettingsSections(hasScope));

const treeRef = ref<HTMLElement | null>(null);
const focusedId = ref<string | null>(null);
const expanded = ref(new Set<string>());

// ---- dynamic children --------------------------------------------------------

const musicProviders = ref<ProviderConfig[]>([]);
const coreConfigs = ref<CoreConfig[]>([]);

async function loadChildren() {
  try {
    const configs = await api.getProviderConfigs(ProviderType.MUSIC);
    musicProviders.value = configs
      .filter((config) => config.enabled)
      .sort((a, b) => providerName(a).localeCompare(providerName(b)));
  } catch (err) {
    console.error("[SettingsTree] provider configs failed", err);
  }
  if (!authManager.hasScope(Scope.CONFIG_CORE_WRITE)) return;
  try {
    const configs = await api.getCoreConfigs();
    coreConfigs.value = configs
      // the task list page of the menu stands in for the background tasks module
      .filter((config) => config.domain !== "background_tasks")
      .sort((a, b) => coreName(a.domain).localeCompare(coreName(b.domain)));
  } catch (err) {
    console.error("[SettingsTree] core configs failed", err);
  }
}

const providerName = (config: ProviderConfig) =>
  config.name ||
  config.default_name ||
  api.providerManifests[config.domain]?.name ||
  config.domain;

function coreName(domain: string) {
  const key = `settings.core_module.${domain}.name`;
  const translated = t(key);
  return translated !== key
    ? translated
    : api.providerManifests[domain]?.name || domain;
}

// ---- nodes -------------------------------------------------------------------

const CORE_ICONS: Record<string, Component> = {
  cache: Database,
  metadata: Tag,
  music: Music,
  players: Speaker,
  player_queues: ListMusic,
  streams: AudioWaveform,
  webserver: Globe,
};

// what the tree lists below a page of the menu besides the pages the menu
// itself has there: the music sources, the core modules, and this fork's own
// frontend pages
function extraChildren(key: string): SettingsTreeNode[] {
  if (key === "music") {
    return musicProviders.value.map((config) => ({
      id: `provider:${config.instance_id}`,
      label: providerName(config),
      providerDomain: config.domain,
      route: {
        name: "editprovider",
        params: { instanceId: config.instance_id },
      },
    }));
  }
  if (key === "system") {
    return coreConfigs.value.map((config) => ({
      id: `core:${config.domain}`,
      label: coreName(config.domain),
      icon: CORE_ICONS[config.domain] ?? Cog,
      route: { name: "editcore", params: { domain: config.domain } },
    }));
  }
  if (key === "interface") {
    return [
      {
        id: "frontendlibraryview",
        label: t("settings.library_view.title"),
        icon: LayoutList,
        route: { name: "frontendlibraryview" },
      },
      {
        id: "frontendduplicates",
        label: t("settings.duplicates.title"),
        icon: Copy,
        route: { name: "frontendduplicates" },
      },
      {
        id: "frontendflow",
        label: t("settings.flow.title"),
        icon: Waypoints,
        route: { name: "frontendflow" },
      },
      {
        id: "frontendkeyboard",
        label: t("settings.keyboard.title"),
        icon: Keyboard,
        route: { name: "frontendkeyboard" },
      },
      {
        id: "frontendplayermenu",
        label: t("settings.player_menu"),
        icon: ListOrdered,
        route: { name: "frontendplayermenu" },
      },
    ];
  }
  return [];
}

function pageNode(page: SettingsMenuPage): SettingsTreeNode {
  const children = [
    ...sectionPages(page.key, hasScope).map(pageNode),
    ...extraChildren(page.key),
  ];
  return {
    id: page.key,
    label: t(page.label),
    icon: page.icon,
    route: page.route,
    children: children.length ? children : undefined,
  };
}

const nodes = computed<SettingsTreeNode[]>(() =>
  sections.value.map((section) =>
    isSettingsDialog(section)
      ? {
          id: section.key,
          label: t(section.label),
          icon: section.icon,
          dialog: section.dialog,
        }
      : pageNode(section),
  ),
);

// ---- which node the route is on ----------------------------------------------

const activeId = computed(() => {
  const name = route.name?.toString() ?? "";
  const params = route.params;
  if (name === "editprovider") {
    const instanceId = params.instanceId as string;
    const domain = embeddedProviderDomain(instanceId);
    const manifest = api.providerManifests[domain];
    const type = api.getProvider(instanceId)?.type ?? manifest?.type;
    if (type === ProviderType.MUSIC) return `provider:${instanceId}`;
    // any other provider is managed on a settings page of its own, or on the
    // page listing its type
    return (
      providerOwnPage(domain)?.key ??
      providerListName(type && providerListType(type, manifest?.provides)) ??
      "music"
    );
  }
  if (name === "editcore") return `core:${params.domain as string}`;
  if (name.startsWith("editplayer") || name === "editqueue") return "players";
  if (name.startsWith("frontend")) return name;
  return routeSettingsPage(name)?.key ?? "";
});

// the nodes above a node, from its section down to the node holding it
function ancestorsOf(
  id: string,
  list: SettingsTreeNode[] = nodes.value,
  trail: SettingsTreeNode[] = [],
): SettingsTreeNode[] | undefined {
  for (const node of list) {
    if (node.id === id) return trail;
    const found =
      node.children && ancestorsOf(id, node.children, [...trail, node]);
    if (found) return found;
  }
  return undefined;
}

// the branches holding the active node are always open
function openActiveBranch() {
  const ancestors = ancestorsOf(activeId.value);
  if (!ancestors?.length) return;
  const next = new Set(expanded.value);
  for (const node of ancestors) next.add(node.id);
  expanded.value = next;
}
watch(activeId, openActiveBranch, { immediate: true });
watch(nodes, openActiveBranch);

interface VisibleRow {
  node: SettingsTreeNode;
  depth: number;
  expanded: boolean;
}

const visibleRows = computed<VisibleRow[]>(() => {
  const rows: VisibleRow[] = [];
  const walk = (list: SettingsTreeNode[], depth: number) => {
    for (const node of list) {
      const isExpanded = !!node.children && expanded.value.has(node.id);
      rows.push({ node, depth, expanded: isExpanded });
      if (node.children && isExpanded) walk(node.children, depth + 1);
    }
  };
  walk(nodes.value, 0);
  return rows;
});

// ---- interaction -------------------------------------------------------------

function toggle(node: SettingsTreeNode) {
  const next = new Set(expanded.value);
  if (next.has(node.id)) next.delete(node.id);
  else next.add(node.id);
  expanded.value = next;
}

function open(node: SettingsTreeNode) {
  focusedId.value = node.id;
  if (node.children && !expanded.value.has(node.id)) {
    expanded.value = new Set(expanded.value).add(node.id);
  }
  if (node.dialog) eventbus.emit("setupFlowDialog", { ...node.dialog });
  else if (node.route) void router.push(node.route);
}

function onRowClick(node: SettingsTreeNode) {
  treeRef.value?.focus({ preventScroll: true });
  open(node);
}

function moveFocus(delta: number) {
  const rows = visibleRows.value;
  if (rows.length === 0) return;
  const index = rows.findIndex((row) => row.node.id === focusedId.value);
  const next = Math.max(0, Math.min(rows.length - 1, index + delta));
  focusedId.value = rows[next].node.id;
}

function onKeydown(event: KeyboardEvent) {
  const row = visibleRows.value.find((r) => r.node.id === focusedId.value);
  switch (event.key) {
    case "ArrowDown":
      event.preventDefault();
      if (!row) focusedId.value = visibleRows.value[0]?.node.id ?? null;
      else moveFocus(1);
      return;
    case "ArrowUp":
      event.preventDefault();
      moveFocus(-1);
      return;
    case "ArrowRight":
      if (!row) return;
      event.preventDefault();
      if (row.node.children && !row.expanded) toggle(row.node);
      else moveFocus(1);
      return;
    case "ArrowLeft":
      if (!row) return;
      event.preventDefault();
      if (row.node.children && row.expanded) toggle(row.node);
      else if (row.depth > 0) {
        const parent = ancestorsOf(row.node.id)?.at(-1);
        if (parent) focusedId.value = parent.id;
      }
      return;
    case "Enter":
    case " ":
      if (!row) return;
      event.preventDefault();
      open(row.node);
      return;
  }
}

onMounted(() => {
  focusedId.value = activeId.value || null;
});

// a hard reload lands here before the socket is up; load once it is (and
// again after a reconnect)
watch(
  () => api.state.value === ConnectionState.INITIALIZED,
  (ready) => {
    if (ready) void loadChildren();
  },
  { immediate: true },
);
</script>

<style scoped>
.settings-tree {
  height: 100%;
  overflow: auto;
  padding: 6px 0;
  outline: none;
  font-size: 13px;
  user-select: none;
}

.settings-tree__row {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  margin: 0 6px;
  padding-right: 8px;
  border-radius: 6px;
  color: rgba(var(--v-theme-fg), 0.72);
  white-space: nowrap;
  cursor: default;
}

.settings-tree__row:hover {
  background: rgba(var(--v-theme-fg), 0.06);
}

.settings-tree__row--section {
  color: rgb(var(--v-theme-fg));
  font-weight: 500;
}

.settings-tree__row--active {
  background: rgba(var(--v-theme-primary), 0.18);
  color: rgb(var(--v-theme-fg));
}

.settings-tree:focus-visible .settings-tree__row--focused {
  box-shadow: inset 0 0 0 1px rgb(var(--v-theme-primary));
}

.settings-tree__chevron {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  flex: none;
  border: 0;
  padding: 0;
  background: transparent;
  color: rgba(var(--v-theme-fg), 0.4);
  cursor: pointer;
}

.settings-tree__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  flex: none;
  color: rgba(var(--v-theme-fg), 0.6);
}

.settings-tree__icon :deep(svg) {
  width: 14px;
  height: 14px;
}

.settings-tree__row--active .settings-tree__icon {
  color: rgb(var(--v-theme-primary));
}

.settings-tree__label {
  flex: 1 1 auto;
  min-width: 0;
  text-align: left;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
