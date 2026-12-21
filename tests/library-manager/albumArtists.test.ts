import { useAlbumArtists } from "@/library-manager/albumArtists";
import { TRACK_COLUMN_BY_ID } from "@/library-manager/columns";
import {
  EventType,
  MediaType,
  type Album,
  type Track,
} from "@/plugins/api/interfaces";
import { flushPromises } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  computed,
  effectScope,
  ref,
  shallowRef,
  watchEffect,
  type EffectScope,
} from "vue";
import { track } from "../fixtures/track";

const mocks = vi.hoisted(() => ({
  getLibraryAlbums: vi.fn(),
  listeners: new Map<string, (evt: unknown) => void>(),
  getItemByUri: vi.fn(),
  synced: new Map<string, () => void>(),
}));

vi.mock("@/plugins/api", () => {
  const api = {
    getLibraryAlbums: mocks.getLibraryAlbums,
    getItemByUri: mocks.getItemByUri,
    subscribe: (event: string, callback: (evt: unknown) => void) => {
      mocks.listeners.set(event, callback);
      return () => mocks.listeners.delete(event);
    },
  };
  return { api, default: api };
});

vi.mock("@/composables/useLibrarySync", () => ({
  onLibrarySyncCompleted: (type: string, callback: () => void) => {
    mocks.synced.set(type, callback);
    return () => mocks.synced.delete(type);
  },
}));

const album = (item_id: string, ...artists: string[]) =>
  ({ item_id, artists: artists.map((name) => ({ name })) }) as Album;

const trackOn = (item_id: string, provider = "library") =>
  track({
    album: { item_id, provider, name: "Album", year: 2001 } as never,
  });

const cell = (item: ReturnType<typeof track>) =>
  TRACK_COLUMN_BY_ID.album_artist.text?.(item);

describe("the Album artist column", () => {
  let scope: EffectScope;
  const rows = shallowRef<Track[]>([]);

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getLibraryAlbums.mockResolvedValue([
      album("7", "Muse"),
      album("8", "Lorde", "Broods"),
    ]);
    scope = effectScope();
    rows.value = [];
  });

  afterEach(() => scope.stop());

  it("loads the albums only once the column is wanted", async () => {
    const wanted = ref(false);
    scope.run(() => useAlbumArtists(wanted, rows));
    await flushPromises();
    expect(mocks.getLibraryAlbums).not.toHaveBeenCalled();
    expect(cell(trackOn("7"))).toBe("");

    wanted.value = true;
    await flushPromises();
    expect(cell(trackOn("7"))).toBe("Muse");
    expect(cell(trackOn("8"))).toBe("Lorde | Broods");
    // a provider's own album can share the number of a library album
    expect(cell(trackOn("7", "spotify--1"))).toBe("");

    wanted.value = false;
    wanted.value = true;
    await flushPromises();
    expect(mocks.getLibraryAlbums).toHaveBeenCalledTimes(1);
  });

  it("fills rows that are on screen already when the albums arrive", async () => {
    scope.run(() => useAlbumArtists(ref(true), rows));
    const shown = scope.run(() => computed(() => cell(trackOn("7"))))!;
    expect(shown.value).toBe("");
    await flushPromises();
    expect(shown.value).toBe("Muse");
  });

  it("reads every page of a large library", async () => {
    const all = Array.from({ length: 2500 }, (_, i) => album(`${i}`, `A${i}`));
    mocks.getLibraryAlbums.mockImplementation(
      async (_f: unknown, _s: unknown, limit: number, offset: number) =>
        all.slice(offset, offset + limit),
    );
    scope.run(() => useAlbumArtists(ref(true), rows));
    await flushPromises();
    expect(cell(trackOn("2499"))).toBe("A2499");
  });

  it("follows an edited album and a finished sync", async () => {
    scope.run(() => useAlbumArtists(ref(true), rows));
    const shown = scope.run(() => computed(() => cell(trackOn("7"))))!;
    await flushPromises();
    expect(shown.value).toBe("Muse");

    mocks.listeners.get(EventType.MEDIA_ITEM_UPDATED)!({
      object_id: `library://${MediaType.ALBUM}/7`,
      data: album("7", "Muse", "Guest"),
    });
    expect(shown.value).toBe("Muse | Guest");

    mocks.getLibraryAlbums.mockResolvedValue([album("7", "Renamed")]);
    // the albums of local files come in with the track sync
    mocks.synced.get(MediaType.TRACK)!();
    await flushPromises();
    expect(shown.value).toBe("Renamed");

    mocks.getLibraryAlbums.mockResolvedValue([album("7", "Again")]);
    mocks.synced.get(MediaType.ALBUM)!();
    await flushPromises();
    expect(shown.value).toBe("Again");
  });

  it("keeps an edit that arrives while the albums load", async () => {
    let finish!: (albums: Album[]) => void;
    mocks.getLibraryAlbums.mockReturnValue(
      new Promise((resolve) => (finish = resolve)),
    );
    scope.run(() => useAlbumArtists(ref(true), rows));
    mocks.listeners.get(EventType.MEDIA_ITEM_UPDATED)!({
      object_id: `library://${MediaType.ALBUM}/7`,
      data: album("7", "Edited"),
    });
    finish([album("7", "Muse")]);
    await flushPromises();
    expect(cell(trackOn("7"))).toBe("Edited");
  });

  it("does not redraw for an update that leaves the artists alone", async () => {
    scope.run(() => useAlbumArtists(ref(true), rows));
    await flushPromises();
    const drawn = vi.fn(() => cell(trackOn("7")));
    scope.run(() => watchEffect(drawn, { flush: "sync" }));
    mocks.listeners.get(EventType.MEDIA_ITEM_UPDATED)!({
      object_id: `library://${MediaType.ALBUM}/7`,
      data: album("7", "Muse"),
    });
    expect(drawn).toHaveBeenCalledTimes(1);
  });

  it("asks once for an album the library's listing leaves out", async () => {
    mocks.getItemByUri.mockImplementation(async (uri: string) => {
      if (uri.endsWith("/99")) throw new Error("not visible");
      return album("50", "Saved Track Artist");
    });
    rows.value = [trackOn("7"), trackOn("50"), trackOn("50"), trackOn("99")];
    scope.run(() => useAlbumArtists(ref(true), rows));
    await flushPromises();
    expect(cell(trackOn("50"))).toBe("Saved Track Artist");
    expect(cell(trackOn("99"))).toBe("");

    // rows of a later page, and a reload, ask only for what is new
    rows.value = [...rows.value, trackOn("51")];
    await flushPromises();
    mocks.synced.get(MediaType.ALBUM)!();
    await flushPromises();
    expect(mocks.getItemByUri.mock.calls.map(([uri]) => uri).sort()).toEqual([
      "library://album/50",
      "library://album/51",
      "library://album/99",
    ]);
    expect(cell(trackOn("50"))).toBe("Saved Track Artist");
  });

  it("tries again after a failed load when the column is shown again", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.getLibraryAlbums.mockRejectedValueOnce(new Error("offline"));
    const wanted = ref(true);
    scope.run(() => useAlbumArtists(wanted, rows));
    await flushPromises();
    expect(cell(trackOn("7"))).toBe("");
    wanted.value = false;
    await flushPromises();
    wanted.value = true;
    await flushPromises();
    expect(cell(trackOn("7"))).toBe("Muse");
    errors.mockRestore();
  });

  it("forgets the albums with the view", async () => {
    scope.run(() => useAlbumArtists(ref(true), rows));
    await flushPromises();
    scope.stop();
    expect(cell(trackOn("7"))).toBe("");
  });
});
