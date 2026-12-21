// No listing names the artists of a track's album, so the Album artist column
// takes them from the album listing, by the id of the album. An album that only
// came along with a saved track is not in that listing and is asked for itself.
import { onLibrarySyncCompleted } from "@/composables/useLibrarySync";
import { api } from "@/plugins/api";
import {
  EventType,
  MediaType,
  type Album,
  type EventMessage,
  type ItemMapping,
} from "@/plugins/api/interfaces";
import { getArtistsString } from "@/helpers/utils";
import { onScopeDispose, shallowRef, triggerRef, watch, type Ref } from "vue";
import type { GridItem } from "./columns";

const PAGE_SIZE = 2000;
const PARALLEL_LOOKUPS = 4;
const ALBUM_URI = `library://${MediaType.ALBUM}/`;

const artistsByAlbumId = shallowRef(new Map<string, string>());

export function albumArtistsText(album: Album | ItemMapping): string {
  if ("artists" in album && album.artists?.length) {
    return getArtistsString(album.artists);
  }
  return album.provider === "library"
    ? (artistsByAlbumId.value.get(String(album.item_id)) ?? "")
    : "";
}

/**
 * Holds the artists of the library's albums from the first time `wanted` is
 * true, and those of the albums in `rows` that the library's listing leaves out.
 */
export function useAlbumArtists(
  wanted: Ref<boolean>,
  rows: Ref<Array<GridItem | undefined>>,
) {
  let generation = 0;
  let requested = false;
  let listed = false;
  let lookingUp = false;
  // what events said while a load was under way, which may have read older rows
  let edits = new Map<string, string>();

  async function load() {
    const own = ++generation;
    requested = true;
    edits = new Map();
    try {
      const next = new Map(artistsByAlbumId.value);
      for (let offset = 0; ; offset += PAGE_SIZE) {
        const albums = await api.getLibraryAlbums(
          undefined,
          undefined,
          PAGE_SIZE,
          offset,
        );
        if (own !== generation) return;
        for (const album of albums) {
          next.set(String(album.item_id), getArtistsString(album.artists));
        }
        if (albums.length < PAGE_SIZE) break;
      }
      for (const [id, artists] of edits) next.set(id, artists);
      artistsByAlbumId.value = next;
      listed = true;
      void lookUpMissing();
    } catch (err) {
      if (own !== generation) return;
      // without a list, showing the column again tries again
      requested = listed;
      console.error("[LibraryManager] album artists unavailable", err);
    }
  }

  function missingAlbums(): string[] {
    const known = artistsByAlbumId.value;
    const missing = new Set<string>();
    for (const row of rows.value) {
      const album = row && "album" in row ? row.album : undefined;
      if (!album || album.provider !== "library") continue;
      const id = String(album.item_id);
      if (!known.has(id)) missing.add(id);
    }
    return [...missing];
  }

  async function lookUpMissing() {
    if (!listed || lookingUp || !wanted.value) return;
    const queue = missingAlbums();
    if (!queue.length) return;
    lookingUp = true;
    const own = generation;
    const found = new Map<string, string>();
    const worker = async () => {
      for (let id = queue.pop(); id && own === generation; id = queue.pop()) {
        // an album that cannot be read stays blank and is not asked for again
        const album = await api
          .getItemByUri(`${ALBUM_URI}${id}`, { suppressGlobalError: true })
          .catch(() => undefined);
        found.set(
          id,
          album && "artists" in album ? getArtistsString(album.artists) : "",
        );
      }
    };
    await Promise.all(Array.from({ length: PARALLEL_LOOKUPS }, worker));
    lookingUp = false;
    if (own === generation) {
      // all at once, so a list sorted by this column moves once
      for (const [id, artists] of found) {
        if (!artistsByAlbumId.value.has(id)) {
          artistsByAlbumId.value.set(id, artists);
        }
      }
      triggerRef(artistsByAlbumId);
    }
    // rows that came in meanwhile
    void lookUpMissing();
  }

  watch(
    wanted,
    (value) => {
      if (value && !requested) void load();
    },
    { immediate: true },
  );
  watch([wanted, rows], () => void lookUpMissing());

  const onAlbumChanged = (evt: EventMessage) => {
    const album = evt.data as Album | undefined;
    if (!requested || !evt.object_id?.startsWith(ALBUM_URI)) return;
    if (!album?.artists) return;
    const id = evt.object_id.slice(ALBUM_URI.length);
    const artists = getArtistsString(album.artists);
    edits.set(id, artists);
    // most updates are about something else, and a sorted list sorts again
    if (artistsByAlbumId.value.get(id) === artists) return;
    artistsByAlbumId.value.set(id, artists);
    triggerRef(artistsByAlbumId);
  };
  // the server holds album events back during a sync; a sync of local files
  // brings its albums in with the tracks
  const reload = () => {
    if (requested) void load();
  };
  const unsubscribers = [
    api.subscribe(EventType.MEDIA_ITEM_ADDED, onAlbumChanged),
    api.subscribe(EventType.MEDIA_ITEM_UPDATED, onAlbumChanged),
    onLibrarySyncCompleted(MediaType.ALBUM, reload),
    onLibrarySyncCompleted(MediaType.TRACK, reload),
  ];
  onScopeDispose(() => {
    generation += 1;
    listed = false;
    unsubscribers.forEach((unsubscribe) => unsubscribe());
    // the next account may see other albums
    artistsByAlbumId.value = new Map();
  });
}
