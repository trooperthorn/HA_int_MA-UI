import { describe, expect, it } from "vitest";
import {
  SendspinDisplaySession,
  displayStorage,
  type DisplaySnapshot,
} from "@/plugins/sendspin-display";

describe("Sendspin browser display", () => {
  it("keeps its identity separate from the browser audio player", () => {
    const written = new Map<string, string>();
    const storage = displayStorage({
      getItem: (key) => written.get(key) ?? null,
      setItem: (key, value) => void written.set(key, value),
    });
    storage.setItem("client_id", "display-1");
    expect([...written.keys()]).toEqual([
      "frontend.sendspin_display.client_id",
    ]);
    expect(storage.getItem("client_id")).toBe("display-1");
  });

  it("reports unsupported and opens no client without the SDK's display roles", async () => {
    const seen: DisplaySnapshot[] = [];
    const session = new SendspinDisplaySession((snapshot) =>
      seen.push(snapshot),
    );
    await session.start();
    expect(seen.at(-1)?.status).toBe("unsupported");
    expect(session.getCurrentServerTimeUs()).toBeNull();
    await session.retryPairing();
    expect(seen.at(-1)?.status).toBe("unsupported");
    session.stop();
    expect(seen.at(-1)?.status).toBe("disconnected");
  });
});
