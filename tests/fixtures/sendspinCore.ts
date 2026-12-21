import { SendspinCore, type SendspinCoreConfig } from "@sendspin/sendspin-js";
import { vi } from "vitest";

type CoreInternals = {
  transport: { sendControl: (message: unknown, role?: string) => void };
  protocolHandler: { sendClientHello: () => void };
  routeControl: (message: unknown, receivedAtUs: number) => void;
  handleBinaryMessage: (frame: ArrayBuffer) => void;
  onTransportClose: () => void;
};

const nowUs = () => Math.floor(performance.now() * 1000);

/**
 * A real SendspinCore with no socket: control messages it would encrypt and
 * send are captured, and server messages are fed in below the transport.
 * Uses fake timers, so call vi.useRealTimers() after each test.
 */
export function sendspinCoreHarness(config: SendspinCoreConfig = {}) {
  vi.useFakeTimers();
  const core = new SendspinCore({ storage: null, ...config });
  const internals = core as unknown as CoreInternals;
  // Untyped on purpose: tests read fields of the captured wire messages.
  const send = vi.fn();
  internals.transport.sendControl = send;
  const sent = (type: string) =>
    send.mock.calls.map(([message]) => message).filter((m) => m.type === type);
  const receive = (type: string, payload: unknown = {}) =>
    internals.routeControl({ type, payload }, nowUs());
  return {
    core,
    send,
    sent,
    receive,
    hello: () => {
      internals.protocolHandler.sendClientHello();
      return sent("client/hello").at(-1);
    },
    activate: (active_roles: string[]) =>
      receive("server/activate", { activities: ["playback"], active_roles }),
    /** Answer every probe of the running clock-sync burst; server clock = local + 1 s. */
    syncClock: () => {
      for (let probe = 0; probe < 8; probe++) {
        const time = sent("client/time").at(-1).payload.client_transmitted;
        vi.advanceTimersByTime(10);
        receive("server/time", {
          client_transmitted: time,
          server_received: time + 1_005_000,
          server_transmitted: time + 1_005_000,
        });
      }
    },
    binary: (frame: Uint8Array) =>
      internals.handleBinaryMessage(frame.slice().buffer),
    closeTransport: () => internals.onTransportClose(),
  };
}
