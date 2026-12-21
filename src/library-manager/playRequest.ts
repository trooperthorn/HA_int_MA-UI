import type { MediaItemTypeOrItemMapping } from "@/plugins/api/interfaces";
import type { GridItem } from "./columns";

/**
 * What to send to play these rows. The server closes a connection over a
 * message above 4 MB, which some 2000 whole rows reach, so a row it can look up
 * in its library goes as its uri. Any other row goes whole: looking that up
 * would cost a request to its provider.
 */
export function playRequest(
  rows: GridItem[],
): Array<MediaItemTypeOrItemMapping | string> {
  return rows.map((row) =>
    row.provider === "library" ? row.uri : (row as MediaItemTypeOrItemMapping),
  );
}
