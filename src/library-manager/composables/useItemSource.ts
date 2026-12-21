import {
  computed,
  onScopeDispose,
  ref,
  shallowRef,
  watch,
  type Ref,
} from "vue";
import { api } from "@/plugins/api";
import {
  EventType,
  MediaType,
  SortDirection,
  SortField,
  type BackgroundTask,
  type EventMessage,
  type Track,
} from "@/plugins/api/interfaces";
import { store } from "@/plugins/store";
import { onLibrarySyncCompleted } from "@/composables/useLibrarySync";
import {
  sortByToGridSort,
  sortItemsLocally,
  TRACK_COLUMNS,
  type GridItem,
} from "../columns";
import {
  collectSyncIssues,
  loadSyncIssueRows,
  syncIssuesKey,
} from "../syncIssues";
import type { ItemRef, LibraryFilter } from "./useLibraryFilter";

export const TRACK_PAGE_SIZE = 200;
// page size when the whole listing is wanted at once
export const LOAD_ALL_PAGE_SIZE = 2000;

export type ItemFilter = LibraryFilter;

// a track the library holds but whose tags are not good enough to file it
export function needsEditing(track: Track): boolean {
  const album = track.album;
  return !album || !("year" in album) || !album.year;
}

const listOf = (values: string[] | undefined) =>
  values && values.length > 0 ? values : undefined;

const idsOf = (values: number[] | undefined) =>
  values && values.length > 0 ? values : undefined;

// the manager keeps a sort as one key ("name", "duration_desc"); the server
// takes the field and the direction apart
const SORT_FIELD_ALIASES: Record<string, SortField> = {
  track_artist_name: SortField.ARTIST_NAME,
  album_artist_name: SortField.ARTIST_NAME,
};

export function serverSort(sortBy: string): [SortField, SortDirection] {
  const desc = sortBy.endsWith("_desc");
  const key = desc ? sortBy.slice(0, -"_desc".length) : sortBy;
  return [
    SORT_FIELD_ALIASES[key] ?? (key as SortField),
    desc ? SortDirection.DESC : SortDirection.ASC,
  ];
}

async function fetchLibraryPage(
  filter: ItemFilter,
  limit: number,
  offset: number,
  summary: boolean | undefined,
): Promise<GridItem[]> {
  const favorite = filter.favoritesOnly || undefined;
  const search = filter.search || undefined;
  const provider = listOf(filter.provider);
  const genre = idsOf(filter.genreIds);
  const [sortField, sortDirection] = serverSort(filter.sortBy);
  switch (filter.mediaType) {
    case MediaType.ARTIST:
      return api.getLibraryArtists(
        favorite,
        search,
        limit,
        offset,
        sortField,
        sortDirection,
        filter.albumArtistsOnly || undefined,
        provider,
        genre,
        undefined,
        undefined,
        summary,
      );
    case MediaType.ALBUM:
      return api.getLibraryAlbums(
        favorite,
        search,
        limit,
        offset,
        sortField,
        sortDirection,
        undefined,
        provider,
        genre,
        undefined,
        summary,
      );
    case MediaType.PLAYLIST:
      return api.getLibraryPlaylists(
        favorite,
        search,
        limit,
        offset,
        sortField,
        sortDirection,
        provider,
        genre,
        undefined,
        summary,
      );
    case MediaType.GENRE:
      return api.getLibraryGenres({
        favorite,
        search,
        limit,
        offset,
        sort_field: sortField,
        sort_direction: sortDirection,
        provider,
      });
    default:
      return api.getLibraryTracks(
        favorite,
        search,
        limit,
        offset,
        sortField,
        sortDirection,
        provider,
        genre,
        undefined,
        summary,
      );
  }
}

/**
 * Pages a listing behind a virtualized grid.
 *
 * Library scope keeps rows sparse by page so the grid can ask for any index;
 * browse scope loads the provider's listing in one go. A change to the
 * filter drops everything and restarts from the top, and responses from a
 * superseded filter are discarded by generation so a slow first page can
 * never overwrite a newer one. The files-to-edit view filters library pages
 * client-side, pulling extra pages until it has filled its own.
 */
const FILTER_KEYS = [
  "scope",
  "mediaType",
  "sortBy",
  "search",
  "favoritesOnly",
  "provider",
  "genreIds",
  "artist",
  "album",
  "playlist",
  "albumArtistsOnly",
  "filesToEdit",
  "browsePath",
  "sortOverride",
  "sortExplicit",
  "issueType",
] as const;

/** Stable identity of a filter: the same listing gives the same key. */
export function filterKey(filter: ItemFilter): string {
  const record = filter as unknown as Record<string, unknown>;
  return FILTER_KEYS.map((key) => {
    const value = record[key];
    if (value === undefined || value === null || value === "") return "";
    if (Array.isArray(value)) return value.join(",");
    if (typeof value === "object") {
      const ref = value as Partial<ItemRef>;
      return `${ref.provider ?? ""}:${ref.item_id ?? ""}`;
    }
    return String(value);
  }).join("\u001f");
}

export interface ItemSourceOptions {
  // the background tasks, for the sync issues listing
  tasks?: Ref<BackgroundTask[]>;
  // rows with genres, dates and popularity; the server's own listing rows
  // leave those out, which is all a list of names needs
  fullRows?: boolean;
}

export function useItemSource(
  filter: Ref<ItemFilter>,
  options: ItemSourceOptions = {},
) {
  // shallow: twenty thousand tracks with nested artists, albums and
  // mappings would otherwise be proxied one by one on first touch
  const rows = shallowRef<GridItem[]>([]);
  const total = ref<number | undefined>(undefined);
  const loading = ref(false);
  const allLoaded = ref(false);
  const loadingAll = ref(false);
  const updateAvailable = ref(false);

  let generation = 0;
  const loadedPages = new Set<number>();
  const inFlight = new Map<number, Promise<void>>();
  // files-to-edit: where the next raw library page starts, and the matches
  // found beyond the page they were found for
  let walk = { offset: 0, matches: [] as GridItem[], done: false };
  const summary = options.fullRows ? false : undefined;
  // the page that came back short, once one has
  let lastPage: number | undefined;

  const hasFilter = computed(
    () =>
      filter.value.favoritesOnly ||
      !!filter.value.search ||
      (filter.value.provider?.length ?? 0) > 0 ||
      (filter.value.genreIds?.length ?? 0) > 0 ||
      !!filter.value.filesToEdit ||
      !!filter.value.artist ||
      !!filter.value.album ||
      !!filter.value.playlist,
  );

  // Whether a filter names a listing the server returns whole (the same set
  // of cases oneShotRequest answers for). Kept as its own predicate because
  // oneShotRequest *performs* the request: calling it to ask the question
  // fires the fetch as a side effect.
  function isOneShot(current: ItemFilter): boolean {
    if (current.scope === "issues" || current.scope === "browse") return true;
    if (current.mediaType === MediaType.TRACK) {
      return !!(current.playlist || current.album || current.artist);
    }
    return current.mediaType === MediaType.ALBUM && !!current.artist;
  }

  // listings taken whole rather than paged: limit 0 asks for every row, the
  // server stops at 500 without it
  function oneShotRequest(current: ItemFilter): Promise<GridItem[]> | null {
    if (current.scope === "issues") {
      const issues = collectSyncIssues(options.tasks?.value ?? []).filter(
        (issue) =>
          (!current.issueType || issue.type === current.issueType) &&
          (!current.provider?.length ||
            current.provider.includes(issue.providerInstance)),
      );
      return loadSyncIssueRows(issues);
    }
    if (current.scope === "browse") {
      // the ".." entry browses back up; the tree is the way up here
      return api
        .browse(
          current.browsePath,
          store.activePlayerId,
          undefined,
          undefined,
          0,
        )
        .then((items) =>
          items.filter(
            (item) =>
              item.media_type !== MediaType.FOLDER || item.name !== "..",
          ),
        );
    }
    if (current.mediaType === MediaType.TRACK && current.playlist) {
      // a playlist's tracks come whole; an artist or album picked beside it
      // narrows them here by name
      const { artist, album } = current;
      return api
        .getPlaylistTracks(
          current.playlist.item_id,
          current.playlist.provider,
          undefined,
          undefined,
          undefined,
          0,
        )
        .then((items) =>
          items
            .filter(
              (item): item is Track => item.media_type === MediaType.TRACK,
            )
            .filter((item) => {
              if (
                artist &&
                !item.artists.some((entry) => entry.name === artist.name)
              ) {
                return false;
              }
              return !album || item.album?.name === album.name;
            }),
        );
    }
    if (current.mediaType === MediaType.TRACK && current.album) {
      return api
        .getAlbumTracks(
          current.album.item_id,
          current.album.provider,
          false,
          undefined,
          0,
        )
        .then((items) => sortBrowseTracksLocally(current, items));
    }
    if (current.mediaType === MediaType.TRACK && current.artist) {
      const { item_id, provider } = current.artist;
      return api
        .getArtistTracks(item_id, provider, undefined, undefined, 0)
        .then((items) =>
          // A library-scoped artist only returns tracks already in the
          // library (server-side, by design: music/artists/artist_tracks
          // does not fall back to the provider catalog). When that's empty
          // fall back to the cross-provider top-tracks listing so artists
          // whose albums are library items but whose individual tracks
          // aren't don't appear to have no songs at all.
          items.length
            ? items
            : api.getArtistTopTracks(
                item_id,
                provider,
                undefined,
                undefined,
                0,
              ),
        )
        .then((items) => sortBrowseTracksLocally(current, items));
    }
    if (current.mediaType === MediaType.ALBUM && current.artist) {
      return api.getArtistAlbums(
        current.artist.item_id,
        current.artist.provider,
        undefined,
        undefined,
        0,
      );
    }
    return null;
  }

  // An artist's or album's track listing comes back in the provider's own
  // (usually disc/track-number) order, which is the right order for it. A
  // title sort is the one server sort still worth honouring locally here,
  // matching Library-scope sorting - but only when the user actually picked
  // it: the toolbar's *default* sort is by name, so gating on the value alone
  // would alphabetize every album listing out of the box (see sortExplicit on
  // LibraryFilter).
  function sortBrowseTracksLocally(
    current: ItemFilter,
    items: GridItem[],
  ): GridItem[] {
    if (!current.sortExplicit) return items;
    const gridSort = sortByToGridSort(current.sortBy, TRACK_COLUMNS);
    if (!gridSort || gridSort.columnId !== "title") return items;
    return sortItemsLocally(items, gridSort, TRACK_COLUMNS);
  }

  // one-shot lists honour the toolbar's search and favorites filter locally
  function applyLocalFilter(current: ItemFilter, items: GridItem[]) {
    const needle = current.search.trim().toLowerCase();
    return items.filter((item) => {
      if (current.favoritesOnly && "favorite" in item && !item.favorite) {
        return false;
      }
      if (!needle) return true;
      const haystack = [
        item.name,
        "artists" in item && Array.isArray(item.artists)
          ? item.artists.map((artist) => artist.name).join(" ")
          : "",
        "album" in item && item.album ? item.album.name : "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(needle);
    });
  }

  function storeCount(mediaType: MediaType): number | undefined {
    switch (mediaType) {
      case MediaType.ARTIST:
        return store.libraryArtistsCount;
      case MediaType.ALBUM:
        return store.libraryAlbumsCount;
      case MediaType.PLAYLIST:
        return store.libraryPlaylistsCount;
      case MediaType.GENRE:
        return store.libraryGenresCount;
      default:
        return store.libraryTracksCount;
    }
  }

  function setStoreCount(mediaType: MediaType, count: number) {
    switch (mediaType) {
      case MediaType.ARTIST:
        store.libraryArtistsCount = count;
        break;
      case MediaType.ALBUM:
        store.libraryAlbumsCount = count;
        break;
      case MediaType.PLAYLIST:
        store.libraryPlaylistsCount = count;
        break;
      case MediaType.GENRE:
        store.libraryGenresCount = count;
        break;
      default:
        store.libraryTracksCount = count;
    }
  }

  async function countFor(current: ItemFilter): Promise<number> {
    const favorite = current.favoritesOnly;
    switch (current.mediaType) {
      case MediaType.ARTIST:
        return api.getLibraryArtistsCount(favorite, !!current.albumArtistsOnly);
      case MediaType.ALBUM:
        return api.getLibraryAlbumsCount(favorite);
      case MediaType.PLAYLIST:
        return api.getLibraryPlaylistsCount(favorite);
      case MediaType.GENRE:
        return api.getLibraryGenresCount(favorite);
      default:
        return api.getLibraryTracksCount(favorite);
    }
  }

  async function refreshTotal(forGeneration: number, recount: boolean) {
    const current = filter.value;
    if (
      current.scope !== "library" ||
      current.artist ||
      current.album ||
      current.playlist
    ) {
      total.value = undefined;
      return;
    }
    if (!hasFilter.value && !current.albumArtistsOnly) {
      total.value = storeCount(current.mediaType);
      if (!recount) return;
      // the store's counts date from when the app started
      const count = await countFor(current);
      setStoreCount(current.mediaType, count);
      if (forGeneration === generation) total.value = count;
      return;
    }
    // the count endpoints only know the favorites (and album artists) filter;
    // anything else leaves the total to whatever the pages return
    if (
      current.search ||
      current.provider?.length ||
      current.genreIds?.length ||
      current.filesToEdit
    ) {
      total.value = undefined;
      return;
    }
    const count = await countFor(current);
    if (forGeneration === generation) total.value = count;
  }

  function commitPage(page: number, items: GridItem[], forGeneration: number) {
    if (forGeneration !== generation) return;
    loadedPages.add(page);
    const start = page * TRACK_PAGE_SIZE;
    const next = rows.value.slice();
    next.length = Math.max(next.length, start + items.length);
    for (let i = 0; i < items.length; i++) next[start + i] = items[i];
    if (items.length < TRACK_PAGE_SIZE) {
      // a short page is the end of the listing; it is only "all loaded"
      // when every page before it is in as well (a letter jump bisects, so
      // the last page can land first)
      const end = start + items.length;
      next.length = end;
      if (total.value === undefined || total.value > end) total.value = end;
      lastPage = page;
    }
    rows.value = next;
    if (lastPage !== undefined && loadedPages.size === lastPage + 1) {
      allLoaded.value = true;
    }
  }

  async function fetchFilesToEditPage(
    current: ItemFilter,
  ): Promise<GridItem[]> {
    // a reload starts a walk of its own; this one keeps to its own state
    const own = walk;
    while (own.matches.length < TRACK_PAGE_SIZE && !own.done) {
      const raw = await api.getLibraryTracks(
        current.favoritesOnly || undefined,
        current.search || undefined,
        TRACK_PAGE_SIZE,
        own.offset,
        ...serverSort(current.sortBy),
        listOf(current.provider),
        idsOf(current.genreIds),
        undefined,
        summary,
      );
      if (own !== walk) return [];
      own.offset += raw.length;
      own.matches.push(...raw.filter(needsEditing));
      own.done = raw.length < TRACK_PAGE_SIZE;
    }
    return own.matches.splice(0, TRACK_PAGE_SIZE);
  }

  function loadPage(offset: number): Promise<void> {
    const page = Math.floor(offset / TRACK_PAGE_SIZE);
    if (
      loadedPages.has(page) ||
      allLoaded.value ||
      (lastPage !== undefined && page > lastPage)
    ) {
      return Promise.resolve();
    }
    const pending = inFlight.get(page);
    if (pending) return pending;

    const forGeneration = generation;
    const current = filter.value;
    loading.value = true;

    const oneShot = oneShotRequest(current);
    let request: Promise<GridItem[]>;
    if (oneShot) {
      request = oneShot.then((items) => applyLocalFilter(current, items));
    } else if (current.filesToEdit) {
      // pages are consumed in order; a jump ahead still has to walk the raw
      // pages between, so the sequential fetch is the only correct one
      request = fetchFilesToEditPage(current);
    } else {
      request = fetchLibraryPage(
        current,
        TRACK_PAGE_SIZE,
        page * TRACK_PAGE_SIZE,
        summary,
      );
    }

    const run = request
      .then((items) => {
        if (oneShot) {
          if (forGeneration !== generation) return;
          loadedPages.add(page);
          rows.value = items;
          allLoaded.value = true;
          total.value = items.length;
          return;
        }
        commitPage(page, items, forGeneration);
      })
      .finally(() => {
        // a reload may have registered a fresh request for the same page
        if (inFlight.get(page) === run) inFlight.delete(page);
        if (forGeneration === generation) loading.value = inFlight.size > 0;
      });
    inFlight.set(page, run);
    return run;
  }

  function ensureLoaded(index: number) {
    if (index < 0) return;
    if (filter.value.filesToEdit) {
      // sequential: only the next unloaded page can be requested
      const nextPage = loadedPages.size;
      if (index >= (nextPage - 1) * TRACK_PAGE_SIZE) {
        void loadPage(nextPage * TRACK_PAGE_SIZE);
      }
      return;
    }
    void loadPage(index - (index % TRACK_PAGE_SIZE));
  }

  // the text the server sorted a listing by, for jumping through it by letter
  function sortKeyText(item: GridItem, sortBy: string): string | undefined {
    const key = sortBy.endsWith("_desc") ? sortBy.slice(0, -5) : sortBy;
    switch (key) {
      case "name":
        return item.name;
      case "sort_name":
        return item.sort_name ?? item.name;
      case "track_artist_name":
      case "album_artist_name":
        return "artists" in item && Array.isArray(item.artists)
          ? item.artists[0]?.name
          : undefined;
      default:
        return undefined;
    }
  }

  /**
   * Index of the first row whose sort text starts with `letters`, paging in
   * whatever the search needs. Fully loaded listings are scanned; paged ones
   * are bisected by page against the server's own order (about log2(pages)
   * requests, which for twenty thousand tracks is seven). Undefined when the
   * listing is not sorted by a name, or nothing matches.
   */
  async function jumpToLetter(letters: string): Promise<number | undefined> {
    const current = filter.value;
    const needle = letters.toLowerCase();
    const textOf = (item: GridItem | undefined) =>
      item ? sortKeyText(item, current.sortBy)?.toLowerCase() : undefined;
    if (!needle || textOf(rows.value.find(Boolean)) === undefined) {
      return undefined;
    }
    const desc = current.sortBy.endsWith("_desc");
    const matches = (index: number) =>
      textOf(rows.value[index])?.startsWith(needle) ?? false;
    const before = (index: number) => {
      const text = textOf(rows.value[index]);
      if (text === undefined) return false;
      return desc ? text > needle : text < needle;
    };

    if (allLoaded.value || current.filesToEdit) {
      const index = rows.value.findIndex((_, i) => matches(i));
      return index >= 0 ? index : undefined;
    }

    if (total.value === undefined) return undefined;
    const forGeneration = generation;
    let lo = 0;
    let hi = Math.max(0, Math.ceil(total.value / TRACK_PAGE_SIZE) - 1);
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      await loadPage(mid * TRACK_PAGE_SIZE);
      if (forGeneration !== generation) return undefined;
      if (before(mid * TRACK_PAGE_SIZE)) lo = mid + 1;
      else hi = mid;
    }
    // the run of matches may begin in the page before the one we landed on
    const start = Math.max(0, lo - 1) * TRACK_PAGE_SIZE;
    await loadPage(start);
    await loadPage(lo * TRACK_PAGE_SIZE);
    if (forGeneration !== generation) return undefined;
    const end = Math.min(rows.value.length, (lo + 1) * TRACK_PAGE_SIZE);
    for (let index = start; index < end; index++) {
      if (matches(index)) return index;
    }
    return undefined;
  }

  /**
   * Page the whole listing in so it can be sorted here on any column. A
   * filter change part-way drops the result.
   */
  async function loadAll(): Promise<void> {
    if (allLoaded.value || loadingAll.value) return;
    const current = filter.value;
    if (isOneShot(current) || current.filesToEdit) return;
    const forGeneration = generation;
    loadingAll.value = true;
    loading.value = true;
    try {
      const all: GridItem[] = [];
      for (;;) {
        const items = await fetchLibraryPage(
          current,
          LOAD_ALL_PAGE_SIZE,
          all.length,
          summary,
        );
        if (forGeneration !== generation) return;
        all.push(...items);
        rows.value = all.slice();
        if (items.length < LOAD_ALL_PAGE_SIZE) break;
      }
      for (let page = 0; page * TRACK_PAGE_SIZE < all.length; page++) {
        loadedPages.add(page);
      }
      allLoaded.value = true;
      total.value = all.length;
    } finally {
      if (forGeneration === generation) {
        loadingAll.value = false;
        loading.value = inFlight.size > 0;
      }
    }
  }

  function restart(recount: boolean) {
    generation += 1;
    loadedPages.clear();
    inFlight.clear();
    walk = { offset: 0, matches: [], done: false };
    lastPage = undefined;
    rows.value = [];
    allLoaded.value = false;
    loadingAll.value = false;
    updateAvailable.value = false;
    loading.value = false;
    void refreshTotal(generation, recount);
    void loadPage(0);
  }

  // callers hand over a fresh object on every change; only a change in
  // content is a new listing (compared field by field, so key order and
  // absent-versus-undefined never count as a change)
  watch(
    () => filterKey(filter.value),
    () => restart(false),
    {
      immediate: true,
    },
  );

  const reload = () => restart(true);

  const unsubscribeAdded = api.subscribe(
    EventType.MEDIA_ITEM_ADDED,
    (evt: EventMessage) => {
      const prefix = `library://${filter.value.mediaType}`;
      if (evt.object_id?.startsWith(prefix)) updateAvailable.value = true;
    },
  );
  const unsubscribeSync = onLibrarySyncCompleted(MediaType.TRACK, () => {
    updateAvailable.value = true;
  });
  // a sync that logged new issues (or cleared old ones) makes the issues
  // listing stale the same way
  if (options.tasks) {
    const tasks = options.tasks;
    watch(
      () => syncIssuesKey(tasks.value),
      (key, previous) => {
        if (previous !== undefined && filter.value.scope === "issues") {
          updateAvailable.value = true;
        }
      },
    );
  }
  onScopeDispose(() => {
    unsubscribeAdded();
    unsubscribeSync();
  });

  return {
    jumpToLetter,
    loadAll,
    rows,
    total,
    loading,
    allLoaded,
    loadingAll,
    updateAvailable,
    ensureLoaded,
    reload,
  };
}
