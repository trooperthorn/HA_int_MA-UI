<template>
  <div class="library-manager">
    <div class="library-manager__toolbar">
      <Button
        variant="ghost"
        size="icon"
        class="size-8"
        :aria-label="$t('library_manager.toggle_tree')"
        :tooltip="$t('library_manager.toggle_tree')"
        @click="setShowTree(!showTree)"
      >
        <PanelLeft :size="16" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        class="size-8"
        :aria-label="$t('library_manager.toggle_strip')"
        :tooltip="$t('library_manager.toggle_strip')"
        :disabled="node.scope !== 'library'"
        @click="setShowStrip(!showStrip)"
      >
        <PanelTop :size="16" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        class="size-8"
        :aria-label="$t('library_manager.toggle_queue')"
        :tooltip="$t('library_manager.toggle_queue')"
        @click="setShowQueue(!showQueue)"
      >
        <PanelRight :size="16" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        class="size-8"
        :aria-label="$t('library_manager.toggle_selected')"
        :tooltip="$t('library_manager.toggle_selected')"
        @click="setShowSelected(!showSelected)"
      >
        <PanelBottom :size="16" />
      </Button>
      <h1 class="library-manager__title">{{ $t("library_manager.title") }}</h1>
      <div class="library-manager__search">
        <Search :size="16" class="library-manager__search-icon" />
        <Input
          ref="searchRef"
          v-model="searchInput"
          type="search"
          :placeholder="$t('library_manager.search_placeholder')"
          class="pl-9 pr-8 h-8"
          @keydown.escape="clearSearch"
          @keydown.enter="grid?.focus()"
        />
        <button
          v-if="searchInput"
          type="button"
          class="library-manager__search-clear"
          :aria-label="$t('clear')"
          @click="clearSearch"
        >
          <X :size="14" />
        </button>
      </div>
      <label class="library-manager__toggle">
        <Switch
          :model-value="toolbar.favoritesOnly"
          @update:model-value="toolbar.favoritesOnly = !!$event"
        />
        <span>{{ $t("library_manager.favorites_only") }}</span>
      </label>
      <Button
        v-if="source.updateAvailable.value"
        variant="outline"
        size="sm"
        class="h-8"
        @click="refreshKeepingPlace()"
      >
        <RefreshCw :size="14" class="mr-2" />
        {{ $t("tooltip.refresh_new_content") }}
      </Button>
      <div class="library-manager__status">
        <span v-if="selection.length > 0">
          {{ $t("items_selected", [selection.length]) }} ·
        </span>
        <span v-if="source.loadingAll.value">
          {{
            $t("library_manager.loading_all", [
              source.rows.value.length.toLocaleString(),
              (source.total.value ?? source.rows.value.length).toLocaleString(),
            ])
          }}
        </span>
        <span v-else-if="source.total.value !== undefined">
          {{ $t("items_total", [source.total.value.toLocaleString()]) }}
        </span>
        <span v-else>
          {{ $t("items_total", [source.rows.value.length.toLocaleString()]) }}
        </span>
        <Spinner v-if="source.loading.value" class="size-3.5 ml-2" />
      </div>
    </div>

    <SplitterGroup
      direction="horizontal"
      auto-save-id="library-manager-main"
      :storage="storage"
      class="library-manager__panes"
    >
      <SplitterPanel
        v-if="showTree"
        id="tree"
        :order="1"
        :default-size="PANE_DEFAULTS.treeSize"
        :min-size="PANE_DEFAULTS.treeMinSize"
        :max-size="40"
        class="library-manager__tree"
      >
        <!-- the selected item's details and actions sit under the tree;
             its artwork is under the queue on the right -->
        <SplitterGroup
          direction="vertical"
          auto-save-id="library-manager-left"
          :storage="storage"
          class="library-manager__main-group"
        >
          <SplitterPanel
            id="tree-body"
            :order="1"
            :min-size="PANE_DEFAULTS.queueMinSize"
            class="library-manager__pane"
          >
            <SourceTree
              ref="tree"
              :active-node="node.node"
              @select="selectFromTree"
            />
          </SplitterPanel>
          <SplitterResizeHandle
            v-if="showSelected"
            id="left-row-handle"
            class="library-manager__handle library-manager__handle--row"
          />
          <SplitterPanel
            v-if="showSelected"
            id="selected-details"
            :order="2"
            :default-size="PANE_DEFAULTS.selectedDetailsSize"
            :min-size="PANE_DEFAULTS.queueMinSize"
            class="library-manager__pane"
          >
            <SelectedPane
              :items="selection"
              variant="details"
              @open-folder="openFolderPath"
            />
          </SplitterPanel>
        </SplitterGroup>
      </SplitterPanel>
      <SplitterResizeHandle
        v-if="showTree"
        id="tree-handle"
        class="library-manager__handle"
      />
      <SplitterPanel id="main" :order="2" class="library-manager__main">
        <SplitterGroup
          direction="vertical"
          auto-save-id="library-manager-strip"
          :storage="storage"
          class="library-manager__main-group"
        >
          <SplitterPanel
            v-if="stripVisible"
            id="strip"
            :order="1"
            :default-size="PANE_DEFAULTS.stripSize"
            :min-size="PANE_DEFAULTS.stripMinSize"
            :max-size="60"
            class="library-manager__strip"
          >
            <BrowserStrip
              ref="strip"
              :storage="storage"
              :picks="browser"
              :provider="node.provider"
              :lead-facet="node.leadFacet"
              @update:picks="applyPicks"
            />
          </SplitterPanel>
          <SplitterResizeHandle
            v-if="stripVisible"
            id="strip-handle"
            class="library-manager__handle library-manager__handle--row"
          />
          <SplitterPanel
            id="grid"
            :order="2"
            class="library-manager__grid-panel"
          >
            <div class="library-manager__chips">
              <template v-if="chips.length > 0">
                <button
                  v-for="chip in chips"
                  :key="chip.key"
                  type="button"
                  class="library-manager__chip"
                  :title="$t('clear')"
                  @click="chip.clear()"
                >
                  <span class="library-manager__chip-kind">{{
                    chip.kind
                  }}</span>
                  <span class="truncate">{{ chip.label }}</span>
                  <X :size="12" />
                </button>
                <button
                  type="button"
                  class="library-manager__chip library-manager__chip--clear"
                  @click="clearBrowser()"
                >
                  {{ $t("library_manager.clear_filters") }}
                </button>
              </template>
              <div class="library-manager__grid-search">
                <Search :size="12" class="library-manager__grid-search-icon" />
                <input
                  v-model="searchInput"
                  type="search"
                  class="library-manager__grid-search-input"
                  :placeholder="$t('search')"
                  :aria-label="$t('library_manager.search_placeholder')"
                  @keydown.escape="clearSearch"
                />
                <button
                  v-if="searchInput"
                  type="button"
                  class="library-manager__grid-search-clear"
                  :aria-label="$t('clear')"
                  @click="clearSearch"
                >
                  <X :size="11" />
                </button>
              </div>
              <Button
                v-if="
                  node.scope === 'library' && node.mediaType === MediaType.TRACK
                "
                variant="outline"
                size="sm"
                class="h-7 ml-2"
                :disabled="!hasLoadedRows"
                :tooltip="$t('library_manager.replace_up_next_hint')"
                @click="replaceUpNext"
              >
                <ListVideo :size="14" class="mr-1.5" />
                {{ $t("library_manager.replace_up_next") }}
              </Button>
            </div>
            <TrackGrid
              ref="grid"
              class="library-manager__grid"
              :rows="displayRows"
              :loading="source.loading.value"
              :row-height="rowHeight"
              :sort-by="gridSortBy"
              :visible-columns="visibleColumns"
              :visibility="visibility"
              :local-sortable="localSortable"
              :menu-items="filterMenuItems"
              @update:sort-by="setSortBy($event)"
              @update:selection="selection = $event"
              @ensure-loaded="source.ensureLoaded"
              @toggle-column="setColumnVisible"
              @resize-column="setColumnWidth"
              @reset-column-widths="resetColumnWidths"
              @focus-search="focusSearch"
              @jump-to-letter="jumpToLetter"
              @open-folder="openFolder"
            />
          </SplitterPanel>
        </SplitterGroup>
      </SplitterPanel>
      <SplitterResizeHandle
        v-if="rightVisible"
        id="right-handle"
        class="library-manager__handle"
      />
      <SplitterPanel
        v-if="rightVisible"
        id="right"
        :order="3"
        :default-size="PANE_DEFAULTS.rightSize"
        :min-size="PANE_DEFAULTS.rightMinSize"
        :max-size="45"
        class="library-manager__right"
      >
        <SplitterGroup
          direction="vertical"
          auto-save-id="library-manager-right"
          :storage="storage"
          class="library-manager__main-group"
        >
          <SplitterPanel
            v-if="showQueue"
            id="queue"
            :order="1"
            :default-size="PANE_DEFAULTS.queueSize"
            :min-size="PANE_DEFAULTS.queueMinSize"
            class="library-manager__pane"
          >
            <QueuePane :visible="showQueue" :selection="selection" />
          </SplitterPanel>
          <SplitterResizeHandle
            v-if="showQueue && showSelected"
            id="right-row-handle"
            class="library-manager__handle library-manager__handle--row"
          />
          <SplitterPanel
            v-if="showSelected"
            id="selected"
            :order="2"
            :min-size="PANE_DEFAULTS.queueMinSize"
            class="library-manager__pane"
          >
            <SelectedPane :items="selection" variant="art" />
          </SplitterPanel>
        </SplitterGroup>
      </SplitterPanel>
    </SplitterGroup>
    <ShortcutHelp v-model:open="helpOpen" />
  </div>
</template>

<script setup lang="ts">
import {
  Disc3,
  ListVideo,
  PanelBottom,
  PanelLeft,
  PanelRight,
  PanelTop,
  RefreshCw,
  Search,
  Tag,
  Users,
  X,
} from "@lucide/vue";
import { toast } from "vue-sonner";
import type { ContextMenuItem } from "@/helpers/context_menu_item";
import { SplitterGroup, SplitterPanel, SplitterResizeHandle } from "reka-ui";
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from "vue";
import { useI18n } from "vue-i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useSidebar } from "@/components/ui/sidebar";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import {
  setUserPreference,
  useUserPreferences,
} from "@/composables/userPreferences";
import { useBackgroundTasks } from "@/composables/background-tasks/useBackgroundTasks";
import { eventbus } from "@/plugins/eventbus";
import { clearUpNext, togglePlayerQueue } from "@/helpers/player_queue";
import { api } from "@/plugins/api";
import {
  MediaType,
  QueueOption,
  type BrowseFolder,
  type MediaItemType,
  type Track,
} from "@/plugins/api/interfaces";
import { store } from "@/plugins/store";
import { useAlbumArtists } from "./albumArtists";
import {
  columnsForMediaType,
  localSortToGridSort,
  sortByForColumns,
  sortItemsLocally,
  type GridColumn,
  type GridItem,
} from "./columns";
import {
  browseTrackContext,
  releaseBrowseTrackContextOnDispose,
} from "./composables/useBrowseTrackOrder";
import { useGridColumns } from "./composables/useGridColumns";
import { useItemSource } from "./composables/useItemSource";
import { useKeymap } from "./composables/useKeymap";
import {
  LIBRARY_NODES,
  useLibraryFilter,
  type BrowserPicks,
  type ItemRef,
  type LibraryFilter,
  type NodeFilter,
} from "./composables/useLibraryFilter";
import { PANE_DEFAULTS, usePaneLayout } from "./composables/usePaneLayout";
import { toggleFavorite } from "./favorites";
import { ensurePlayer } from "./playerGate";
import { playRequest } from "./playRequest";
import { pinRowsToSource } from "./sourcePin";
import BrowserStrip from "./panes/BrowserStrip.vue";
import QueuePane from "./panes/QueuePane.vue";
import SelectedPane from "./panes/SelectedPane.vue";
import ShortcutHelp from "./panes/ShortcutHelp.vue";
import SourceTree from "./panes/SourceTree.vue";
import TrackGrid from "./panes/TrackGrid.vue";

defineOptions({ name: "LibraryManager" });

const SORT_PREFERENCE_KEY = "libraryManager.sortBy";
const DEFAULT_SORT = "name";

const { t } = useI18n();
const { getPreference } = useUserPreferences();
const {
  visibility,
  visibleColumns: visibleTrackColumns,
  rowHeight,
  applyWidths,
  setColumnVisible,
  setColumnWidth,
  resetColumnWidths,
} = useGridColumns();
const {
  storage,
  showTree,
  showStrip,
  showQueue,
  showSelected,
  setShowTree,
  setShowStrip,
  setShowQueue,
  setShowSelected,
} = usePaneLayout();

// the right column holds the queue over the selected item; it goes with both
const rightVisible = computed(() => showQueue.value || showSelected.value);
const {
  node,
  toolbar,
  browser,
  filter: rawFilter,
  selectNode,
  setGenres,
  setArtist,
  setAlbum,
  setPlaylist,
  setPicks,
  clearBrowser,
} = useLibraryFilter();

// the browser narrows library listings, whole or per source; browsed folders
// have nothing to narrow
const stripVisible = computed(
  () => showStrip.value && node.scope === "library",
);

interface FilterChip {
  key: string;
  kind: string;
  label: string;
  clear: () => void;
}

const chips = computed<FilterChip[]>(() => {
  const active = rawFilter.value;
  const list: FilterChip[] = [];
  for (const genre of browser.genres) {
    if (!active.genreIds) break;
    list.push({
      key: `genre:${genre.id}`,
      kind: t("genre"),
      label: genre.name,
      clear: () =>
        setGenres(browser.genres.filter((other) => other.id !== genre.id)),
    });
  }
  if (active.artist) {
    list.push({
      key: "artist",
      kind: t("artist"),
      label: active.artist.name,
      clear: () => setArtist(undefined),
    });
  }
  if (active.album) {
    list.push({
      key: "album",
      kind: t("album"),
      label: active.album.name,
      clear: () => setAlbum(undefined),
    });
  }
  if (active.playlist) {
    list.push({
      key: "playlist",
      kind: t("playlist"),
      label: active.playlist.name,
      clear: () => setPlaylist(undefined),
    });
  }
  return list;
});

// the source tree takes the sidebar's place while the manager is open
const sidebar = useSidebar();
let sidebarWasOpen = true;
onMounted(() => {
  sidebarWasOpen = sidebar.open.value;
  if (!sidebar.isMobile.value) sidebar.setOpen(false);
});
onBeforeUnmount(() => {
  if (!sidebar.isMobile.value) sidebar.setOpen(sidebarWasOpen);
});

const searchInput = ref("");
const searchRef = ref<{ $el?: HTMLElement } | null>(null);
const selection = ref<GridItem[]>([]);
let searchTimer: ReturnType<typeof setTimeout> | undefined;
const grid = ref<InstanceType<typeof TrackGrid> | null>(null);
const tree = ref<InstanceType<typeof SourceTree> | null>(null);
const strip = ref<InstanceType<typeof BrowserStrip> | null>(null);

// a new listing starts clean: moving to another node (the library, a
// source, a folder) drops the search, the favorites switch and the browser
// strip's picks. The sort stays, it is the user's preference.
function selectFromTree(next: NodeFilter) {
  if (next.node !== node.node) {
    clearBrowser();
    clearTimeout(searchTimer);
    searchInput.value = "";
    toolbar.search = "";
    toolbar.favoritesOnly = false;
  }
  selectNode(next);
}

// the grid's sort is remembered per user; the toolbar object is what the
// filter reads, so the preference feeds it and the grid writes it back
const storedSort = getPreference<string>(SORT_PREFERENCE_KEY, DEFAULT_SORT);
// "the user picked this sort" versus "nobody touched the default": the stored
// preference only exists once a sort has been picked, and a pick made in this
// session says so directly. Listings that arrive in a meaningful order of
// their own (an album's tracks) only get re-sorted when the answer is yes -
// see sortExplicit on LibraryFilter.
const storedSortRaw = getPreference<string>(SORT_PREFERENCE_KEY);
const sortPicked = ref(false);
const sortExplicit = computed(
  () => sortPicked.value || storedSortRaw.value !== undefined,
);

function setSortBy(value: string) {
  sortPicked.value = true;
  toolbar.sortBy = value;
}
watch(
  storedSort,
  (value) => {
    toolbar.sortBy = value;
  },
  { immediate: true },
);
watch(
  () => toolbar.sortBy,
  (value) => {
    if (value !== storedSort.value)
      void setUserPreference(SORT_PREFERENCE_KEY, value);
  },
);

// search is applied a beat after typing stops so a fast typist does not
// issue a request per keystroke
watch(searchInput, (value) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    toolbar.search = value.trim();
  }, 250);
});

const columns = computed<readonly GridColumn[]>(() =>
  columnsForMediaType(node.mediaType, node.scope),
);

const visibleColumns = computed<GridColumn[]>(() =>
  node.scope === "library" && node.mediaType === MediaType.TRACK
    ? visibleTrackColumns.value
    : applyWidths(
        columns.value.filter((column) => column.fixed || column.defaultVisible),
      ),
);

// ---- row menu: filter the browser by the row ---------------------------------

// the strip only narrows library track listings
const canFilterByRow = computed(
  () => node.scope === "library" && node.mediaType === MediaType.TRACK,
);

async function filterByGenreName(name: string) {
  const matches = await api.getLibraryGenres({
    search: name,
    limit: 20,
    // every genre a track has, not only the server's default ones
    media_type: MediaType.TRACK,
    summary: false,
  });
  // a file's tag may be an alias of the library's genre
  const wanted = name.toLowerCase();
  const genre =
    matches.find((candidate) => candidate.name.toLowerCase() === wanted) ??
    matches.find((candidate) =>
      candidate.genre_aliases?.some((alias) => alias.toLowerCase() === wanted),
    );
  if (!genre) {
    toast.info(t("library_manager.genre_not_found", [name]));
    return;
  }
  setGenres([{ id: Number(genre.item_id), name: genre.name }]);
}

// Narrowing the listing to an artist/album leaves whatever text was in the
// search box applied to the *previous* listing; a stale filter can then hide
// everything in the newly selected artist/album ("I select something and it
// looks like I have no Albums"), so every path that changes the picks clears
// it the same way selectFromTree already does when switching nodes - the
// browser strip's own clicks included, which is the one users actually take.
// The pending debounce is cancelled too, or it would write the old text back
// 250ms later.
function applyPicks(picks: BrowserPicks) {
  clearTimeout(searchTimer);
  searchInput.value = "";
  toolbar.search = "";
  setPicks(picks);
}

const currentPicks = (): BrowserPicks => ({
  genres: browser.genres,
  artist: browser.artist,
  album: browser.album,
  playlist: browser.playlist,
});

function browseToArtist(artist: ItemRef) {
  applyPicks({ ...currentPicks(), artist });
  grid.value?.focus();
}

function browseToAlbum(album: ItemRef) {
  applyPicks({ ...currentPicks(), album });
  grid.value?.focus();
}

function filterMenuItems(targets: GridItem[]): ContextMenuItem[] {
  if (!canFilterByRow.value || targets.length === 0) return [];
  const track = targets[0] as Track;
  const items: ContextMenuItem[] = [];
  const artists = track.artists ?? [];
  if (artists.length === 1) {
    items.push({
      label: "library_manager.filter_by_artist",
      icon: Users,
      action: () => browseToArtist(artists[0]),
    });
  } else if (artists.length > 1) {
    items.push({
      label: "library_manager.filter_by_artist",
      icon: Users,
      subItems: artists.map((artist) => ({
        label: artist.name,
        action: () => browseToArtist(artist),
      })),
    });
  }
  const album = track.album;
  if (album) {
    items.push({
      label: "library_manager.filter_by_album",
      icon: Disc3,
      action: () => browseToAlbum(album),
    });
  }
  const genres = track.metadata?.genres ?? [];
  if (genres.length === 1) {
    items.push({
      label: "library_manager.filter_by_genre",
      icon: Tag,
      action: () => void filterByGenreName(genres[0]),
    });
  } else if (genres.length > 1) {
    items.push({
      label: "library_manager.filter_by_genre",
      icon: Tag,
      subItems: genres.map((genre) => ({
        label: genre,
        action: () => void filterByGenreName(genre),
      })),
    });
  }
  return items;
}

// a listing only accepts the sort keys its columns carry
const filter = computed<LibraryFilter>(() => ({
  ...rawFilter.value,
  sortBy:
    sortByForColumns(rawFilter.value.sortBy, columns.value) ??
    rawFilter.value.sortBy,
  sortExplicit: sortExplicit.value,
}));

// the sync tasks' logs feed the Sync issues listing
const { tasks } = useBackgroundTasks();
const source = useItemSource(filter, { tasks, fullRows: true });

// the grid shows the sort the user picked, local or server-side; the request
// carries only the server-side one
const gridSortBy = computed(() =>
  localSortToGridSort(toolbar.sortBy) ? toolbar.sortBy : filter.value.sortBy,
);

useAlbumArtists(
  computed(
    () =>
      visibleColumns.value.some((column) => column.id === "album_artist") ||
      localSortToGridSort(toolbar.sortBy)?.columnId === "album_artist",
  ),
  source.rows,
);

// browse folders and narrowed lists arrive whole; the library pages itself
// in on demand, so every listing can be sorted here except the sequential
// files-to-edit walk
const localSortable = computed(() => !node.filesToEdit);

// a local sort needs every row present
watch(
  [() => toolbar.sortBy, () => source.allLoaded.value],
  ([sortBy, allLoaded]) => {
    if (localSortToGridSort(sortBy) && !allLoaded) void source.loadAll();
  },
  { immediate: true },
);

// a listing narrowed to one source plays through that source (see
// sourcePin.ts for why the rows carry the source's own uri)
const pinnedSource = computed(() => {
  const providers = filter.value.provider;
  return filter.value.scope === "library" && providers?.length === 1
    ? providers[0]
    : undefined;
});

// a fully loaded listing can be sorted here on any column
const displayRows = computed<GridItem[]>(() => {
  const local = localSortToGridSort(toolbar.sortBy);
  const rows =
    !local || !source.allLoaded.value
      ? source.rows.value
      : sortItemsLocally(source.rows.value, local, columns.value);
  const instance = pinnedSource.value;
  return instance ? pinRowsToSource(rows, instance) : rows;
});

// a paged listing's rows array is sparse, so its length is the listing's total
// and not what is loaded: "has something to queue" has to look for a row that
// is actually there (some() skips the holes and stops at the first one)
const hasLoadedRows = computed(() => displayRows.value.some((row) => !!row));

// published so a double-click on an artist/album in the browser strip above
// can play the tracks in the order shown in the table below (see
// useBrowseTrackOrder.ts)
watch(
  () => [
    node.scope,
    node.mediaType,
    browser.artist,
    browser.album,
    displayRows.value,
  ],
  () => {
    browseTrackContext.value =
      node.scope === "library" &&
      node.mediaType === MediaType.TRACK &&
      (browser.artist || browser.album)
        ? {
            artist: browser.artist,
            album: browser.album,
            rows: displayRows.value,
          }
        : undefined;
  },
  { immediate: true },
);
releaseBrowseTrackContextOnDispose();

// single control intentionally covering two originally-separate asks
// ("Replace Up Next" and "Use as Up Next") that turned out to describe the
// same behaviour once product merged them: drop everything after the
// current track and queue the currently visible (filtered + sorted) rows
// after it, in the order shown, without requiring playback to already be
// coming from this listing
async function replaceUpNext() {
  // The user means "queue the list I am looking at", so the whole listing has
  // to be here first: while scrolling a paged library listing, rows is sparse
  // by page (commitPage only fills the pages that loaded) and its holes would
  // go over the wire as nulls. Load the rest, then drop any hole that is
  // still there - the sequential files-to-edit walk cannot be loaded in one
  // go - and say so rather than silently queueing a different set than the
  // one on screen.
  if (!source.allLoaded.value) await source.loadAll();
  const shown = displayRows.value;
  const items = shown.filter((row): row is GridItem => !!row);
  if (!items.length || !(await ensurePlayer())) return;
  if (items.length < shown.length || !source.allLoaded.value) {
    toast.info(
      t("library_manager.replace_up_next_partial", [
        items.length.toLocaleString(),
      ]),
    );
  }
  try {
    await clearUpNext();
    await api.playMedia(playRequest(items), QueueOption.ADD);
  } catch (error) {
    // clearUpNext now waits for its deletes, so a queue the server refused
    // ends up here instead of being lost
    console.error("Replace up next failed:", error);
    toast.error(t("play_failed"));
  }
}

// a refresh reloads the same listing; the grid returns to where it was
// once the first page is back
function refreshKeepingPlace() {
  const top = grid.value?.scrollTop() ?? 0;
  source.reload();
  strip.value?.reload();
  tree.value?.reload();
  if (top <= 0) return;
  const stop = watch(
    () => source.rows.value.length,
    (length) => {
      if (length === 0) return;
      stop();
      void nextTick(() => grid.value?.scrollTo(top));
    },
  );
}

async function jumpToLetter(letters: string) {
  const index = await source.jumpToLetter(letters);
  if (index !== undefined) grid.value?.scrollToIndex(index);
}

function openFolder(folder: BrowseFolder) {
  openFolderPath(folder.path, folder.provider);
}

function openFolderPath(path: string, provider: string) {
  selectFromTree({
    scope: "browse",
    node: `browse:${path}`,
    mediaType: MediaType.FOLDER,
    browsePath: path,
    provider: [provider],
  });
}

function focusSearch() {
  const el = searchRef.value?.$el;
  const input =
    el instanceof HTMLInputElement ? el : el?.querySelector?.("input");
  input?.focus();
  input?.select();
}

function clearSearch() {
  searchInput.value = "";
  grid.value?.focus();
}

// ---- keyboard ----------------------------------------------------------------

const helpOpen = ref(false);

// the playing track's row, if it is paged in; otherwise its name is looked
// up the way a typed letter is
async function locateNowPlaying() {
  const current = store.curQueueItem?.media_item as Track | undefined;
  if (!current) return;
  const index = displayRows.value.findIndex(
    (row) => row?.item_id === current.item_id,
  );
  if (index >= 0) {
    grid.value?.scrollToIndex(index);
  } else {
    await jumpToLetter(current.name);
    grid.value?.scrollToTrack(current.item_id);
  }
  grid.value?.focus();
}

useKeymap({
  actions: {
    playSelectedNext: () => {
      const items = selection.value;
      if (items.length) {
        void ensurePlayer().then((ready) => {
          if (ready) void api.playMedia(playRequest(items), QueueOption.NEXT);
        });
      }
    },
    addSelectedToQueue: () => {
      const items = selection.value;
      if (items.length) {
        void ensurePlayer().then((ready) => {
          if (ready) void api.playMedia(playRequest(items), QueueOption.ADD);
        });
      }
    },
    locateNowPlaying: () => void locateNowPlaying(),
    toggleFavorite: () => {
      for (const item of selection.value) {
        if ("favorite" in item) toggleFavorite(item);
      }
    },
    toggleSelectedPane: () => void setShowSelected(!showSelected.value),
    addToPlaylist: () => {
      const tracks = selection.value.filter(
        (item) => item.media_type === MediaType.TRACK,
      );
      if (tracks.length) {
        eventbus.emit("playlistdialog", { items: tracks as MediaItemType[] });
      }
    },
    goNowPlaying: togglePlayerQueue,
    goLibrary: () => selectFromTree(LIBRARY_NODES.library),
    goArtists: () => selectFromTree(LIBRARY_NODES.artists),
    goAlbums: () => selectFromTree(LIBRARY_NODES.albums),
    goGenres: () => selectFromTree(LIBRARY_NODES.genres),
    goPlaylists: () => selectFromTree(LIBRARY_NODES.playlists),
    sortByColumn: (column) => grid.value?.sortByIndex(column),
    refresh: () => refreshKeepingPlace(),
    toggleStrip: () => void setShowStrip(!showStrip.value),
    toggleQueuePane: () => void setShowQueue(!showQueue.value),
    showHelp: () => {
      helpOpen.value = true;
    },
  },
});
</script>

<style scoped>
.library-manager {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.library-manager__toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  height: 48px;
  padding: 0 12px 0 8px;
  flex: none;
  border-bottom: 1px solid rgba(var(--v-theme-fg), 0.08);
}

.library-manager__title {
  font-size: 15px;
  font-weight: 500;
  line-height: 1;
  margin: 0;
}

.library-manager__search {
  position: relative;
  width: 360px;
}

.library-manager__search-icon {
  position: absolute;
  left: 10px;
  top: 50%;
  transform: translateY(-50%);
  color: rgba(var(--v-theme-fg), 0.5);
  pointer-events: none;
}

.library-manager__search-clear {
  position: absolute;
  right: 6px;
  top: 50%;
  transform: translateY(-50%);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border: 0;
  border-radius: 10px;
  padding: 0;
  background: transparent;
  color: rgba(var(--v-theme-fg), 0.55);
  cursor: pointer;
}

.library-manager__search-clear:hover {
  color: rgb(var(--v-theme-fg));
  background: rgba(var(--v-theme-fg), 0.08);
}

.library-manager__toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  cursor: pointer;
}

.library-manager__status {
  display: flex;
  align-items: center;
  margin-left: auto;
  font-size: 12px;
  color: rgba(var(--v-theme-fg), 0.55);
  white-space: nowrap;
}

.library-manager__panes {
  flex: 1;
  min-height: 0;
}

.library-manager__tree {
  background: rgb(var(--v-theme-panel));
  min-height: 0;
}

.library-manager__main {
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
}

.library-manager__right {
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  background: rgb(var(--v-theme-panel));
}

.library-manager__pane {
  min-height: 0;
}

.library-manager__main-group {
  flex: 1;
  min-height: 0;
}

.library-manager__strip {
  min-height: 0;
}

.library-manager__grid-panel {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.library-manager__grid {
  flex: 1;
  min-height: 0;
}

.library-manager__chips {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  padding: 6px 12px;
  flex: none;
  border-bottom: 1px solid rgba(var(--v-theme-fg), 0.08);
}

.library-manager__chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 260px;
  height: 24px;
  padding: 0 8px;
  border: 0;
  border-radius: 12px;
  background: rgba(var(--v-theme-primary), 0.18);
  color: rgb(var(--v-theme-fg));
  font-size: 12px;
  cursor: pointer;
}

.library-manager__chip:hover {
  background: rgba(var(--v-theme-primary), 0.28);
}

.library-manager__chip-kind {
  color: rgba(var(--v-theme-fg), 0.55);
}

.library-manager__chip--clear {
  background: transparent;
  color: rgba(var(--v-theme-fg), 0.6);
}

.library-manager__chip--clear:hover {
  background: rgba(var(--v-theme-fg), 0.08);
}

.library-manager__grid-search {
  position: relative;
  margin-left: auto;
  width: 220px;
  flex: none;
}

.library-manager__grid-search-icon {
  position: absolute;
  left: 8px;
  top: 50%;
  transform: translateY(-50%);
  color: rgba(var(--v-theme-fg), 0.45);
  pointer-events: none;
}

.library-manager__grid-search-input {
  width: 100%;
  height: 24px;
  padding: 0 22px 0 26px;
  border-radius: 12px;
  border: 0;
  background: rgba(var(--v-theme-fg), 0.06);
  color: rgb(var(--v-theme-fg));
  font-size: 12px;
  outline: none;
}

.library-manager__grid-search-input:focus {
  background: rgba(var(--v-theme-fg), 0.1);
}

.library-manager__grid-search-input::-webkit-search-cancel-button {
  display: none;
}

.library-manager__grid-search-clear {
  position: absolute;
  right: 4px;
  top: 50%;
  transform: translateY(-50%);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border: 0;
  border-radius: 8px;
  padding: 0;
  background: transparent;
  color: rgba(var(--v-theme-fg), 0.5);
  cursor: pointer;
}

.library-manager__grid-search-clear:hover {
  color: rgb(var(--v-theme-fg));
  background: rgba(var(--v-theme-fg), 0.1);
}

.library-manager__handle.library-manager__handle--row {
  width: 100%;
  height: 8px;
  border: 0;
  border-top: 1px solid rgba(var(--v-theme-fg), 0.08);
  border-bottom: 1px solid rgba(var(--v-theme-fg), 0.08);
  cursor: row-resize;
}

.library-manager__handle.library-manager__handle--row::after {
  width: 48px;
  height: 3px;
}

.library-manager__handle {
  width: 6px;
  flex: none;
  background: rgb(var(--v-theme-panel));
  border-left: 1px solid rgba(var(--v-theme-fg), 0.08);
  border-right: 1px solid rgba(var(--v-theme-fg), 0.08);
  cursor: col-resize;
  position: relative;
}

.library-manager__handle::after {
  content: "";
  position: absolute;
  left: 50%;
  top: 50%;
  width: 2px;
  height: 28px;
  transform: translate(-50%, -50%);
  border-radius: 1px;
  background: rgba(var(--v-theme-fg), 0.22);
}

.library-manager__handle:hover::after,
.library-manager__handle[data-state="drag"]::after {
  background: rgb(var(--v-theme-primary));
}
</style>
