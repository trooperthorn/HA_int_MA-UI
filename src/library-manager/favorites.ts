import { setFavoriteState } from "@/helpers/favorites";
import { api } from "@/plugins/api";
import type { MediaItem } from "@/plugins/api/interfaces";

/** Like an item, or take the like off one that has it. */
export function toggleFavorite(item: MediaItem): void {
  if (item.favorite) {
    void api.removeItemFromFavorites(item.media_type, item.item_id);
    // shown before the server confirms it
    setFavoriteState(item, null);
  } else {
    // sets the state on the item itself
    void api.addItemToFavorites(item);
  }
}
