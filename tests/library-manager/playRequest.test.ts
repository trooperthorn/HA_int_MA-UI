import { playRequest } from "@/library-manager/playRequest";
import { expect, it } from "vitest";
import { track } from "../fixtures/track";

it("sends library rows as uris and leaves the others whole", () => {
  const pinned = {
    ...track({ item_id: "2" }),
    uri: "filesystem_local--1://track/a.flac",
  };
  const streamed = track({ item_id: "x", provider: "spotify--1" });
  expect(playRequest([track({ item_id: "1" }), pinned, streamed])).toEqual([
    "library://track/1",
    // the source a listing was narrowed to
    "filesystem_local--1://track/a.flac",
    streamed,
  ]);
});
