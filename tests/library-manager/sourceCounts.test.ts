import { countSourceItems } from "@/library-manager/sourceCounts";
import { describe, expect, it, vi } from "vitest";
import { track } from "../fixtures/track";

const getLibraryTracks = vi.hoisted(() => vi.fn());
vi.mock("@/plugins/api", () => ({ api: { getLibraryTracks } }));

describe("countSourceItems", () => {
  it("counts a source's genres from full rows", async () => {
    // the short rows of a listing have no genres
    getLibraryTracks.mockImplementation(async (...args: unknown[]) =>
      [["Rock", "Pop"], ["Rock"]].map((genres) =>
        track({ metadata: args[9] === false ? { genres } : {} }),
      ),
    );
    expect(await countSourceItems("genres", "spotify--1")).toBe(2);
  });
});
