import type {
  ServerStateMetadata,
  SendspinStorage,
} from "@sendspin/sendspin-js";

export type DisplayConnectionState =
  | "connecting"
  | "pairing"
  | "ready"
  | "disconnected"
  | "unsupported"
  | "failed";

export interface DisplaySnapshot {
  status: DisplayConnectionState;
  clientId: string | null;
  metadata: ServerStateMetadata | null;
  artworkUrls: Array<string | null>;
  error: string | null;
}

const DISPLAY_STORAGE_PREFIX = "frontend.sendspin_display.";

/** A separate stable identity keeps a wall display from replacing this browser's audio player. */
export function displayStorage(
  backing: Pick<Storage, "getItem" | "setItem">,
): SendspinStorage {
  return {
    getItem: (key) => backing.getItem(DISPLAY_STORAGE_PREFIX + key),
    setItem: (key, value) =>
      backing.setItem(DISPLAY_STORAGE_PREFIX + key, value),
  };
}

/**
 * The display needs a Sendspin client that advertises only the metadata and
 * artwork roles. That came from the fork's patch of @sendspin/sendspin-js
 * 5.0.0; 6.1.0 has no such client, and the patch has not been ported to it.
 * Until it is, the session reports "unsupported" and opens no connection. The
 * previous implementation is in this file's history, and its artwork framer
 * is still in sendspin-artwork.ts.
 */
export class SendspinDisplaySession {
  readonly snapshot: DisplaySnapshot = {
    status: "disconnected",
    clientId: null,
    metadata: null,
    artworkUrls: [null, null],
    error: null,
  };

  constructor(private readonly onChange: (snapshot: DisplaySnapshot) => void) {}

  getCurrentServerTimeUs(): number | null {
    return null;
  }

  private publish(update: Partial<DisplaySnapshot>): void {
    Object.assign(this.snapshot, update);
    this.onChange({ ...this.snapshot });
  }

  async start(): Promise<void> {
    this.publish({ status: "unsupported", metadata: null, error: null });
  }

  async retryPairing(): Promise<void> {
    this.publish({ status: "unsupported" });
  }

  stop(): void {
    this.publish({ status: "disconnected", metadata: null });
  }
}
