// The fork's patch of @sendspin/sendspin-js routes FLAC through the
// browser's AudioDecoder the way Opus already is. This drives the real
// decoder with a fake AudioDecoder and checks the configuration it gets and
// what becomes of its output.
import { SendspinDecoder } from "@sendspin/sendspin-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const configure = vi.fn();
const decode = vi.fn();
const isConfigSupported = vi.fn(async (config: unknown) => ({
  supported: true,
  config,
}));

type DecoderInit = {
  output: (audioData: unknown) => void;
  error: (error: Error) => void;
};
const browserDecoders: FakeAudioDecoder[] = [];

class FakeAudioDecoder {
  state = "unconfigured";
  static isConfigSupported = isConfigSupported;
  constructor(readonly init: DecoderInit) {
    browserDecoders.push(this);
  }
  configure(config: unknown) {
    configure(config);
    this.state = "configured";
  }
  decode(chunk: unknown) {
    decode(chunk);
  }
  close() {
    this.state = "closed";
  }
  /** The browser closes a decoder before it reports the error. */
  fail() {
    this.close();
    this.init.error(new Error("Decoding error"));
  }
}

/** Two stereo frames; like the browser's, it converts only when asked to. */
function audioData(format: string, sampleRate: number) {
  return {
    format,
    sampleRate,
    timestamp: 0,
    numberOfChannels: 2,
    numberOfFrames: 2,
    copyTo: (
      target: Float32Array,
      options: { planeIndex: number; format?: string },
    ) => {
      if ((options.format ?? format) !== "f32-planar")
        throw new Error("Not a float plane");
      target.set(options.planeIndex === 0 ? [0.5, -0.5] : [0.25, -0.25]);
    },
    close: vi.fn(),
  };
}

class FakeEncodedAudioChunk {
  constructor(
    public init: { type: string; timestamp: number; data: unknown },
  ) {}
}

const header = new Uint8Array([0x66, 0x4c, 0x61, 0x43, 0x80, 0, 0, 34]);
const headerBase64 = btoa(String.fromCharCode(...header));

// type(1) timestamp_us(8) send_ahead(4), then the encoded frame
function audioMessage(payload: Uint8Array, timestampUs = 123456n): ArrayBuffer {
  const message = new Uint8Array(13 + payload.length);
  message[0] = 4;
  new DataView(message.buffer).setBigInt64(1, timestampUs, false);
  message.set(payload, 13);
  return message.buffer;
}

const frame = new Uint8Array([0xff, 0xf8, 1, 2, 3]);
const flac = (sample_rate: number) => ({
  codec: "flac",
  sample_rate,
  channels: 2,
  bit_depth: 16,
  codec_header: headerBase64,
});

/** The upstream FLAC path; every chunk decodes to one 48 kHz sample. */
function stubDecodeAudioData() {
  const decodeAudioData = vi.fn(async (_data: ArrayBuffer) => ({
    numberOfChannels: 1,
    sampleRate: 48000,
    getChannelData: () => new Float32Array([0.5]),
  }));
  (globalThis as Record<string, unknown>).OfflineAudioContext = class {
    decodeAudioData = decodeAudioData;
  };
  return decodeAudioData;
}

describe("SendspinDecoder with the fork's FLAC patch", () => {
  const globals = globalThis as Record<string, unknown>;
  let hadDecoder: unknown;
  let hadChunk: unknown;
  let hadOffline: unknown;

  beforeEach(() => {
    hadDecoder = globals.AudioDecoder;
    hadChunk = globals.EncodedAudioChunk;
    hadOffline = globals.OfflineAudioContext;
    globals.AudioDecoder = FakeAudioDecoder;
    globals.EncodedAudioChunk = FakeEncodedAudioChunk;
    browserDecoders.length = 0;
    configure.mockClear();
    decode.mockClear();
    isConfigSupported.mockClear();
  });

  afterEach(() => {
    globals.AudioDecoder = hadDecoder;
    globals.EncodedAudioChunk = hadChunk;
    globals.OfflineAudioContext = hadOffline;
  });

  it("configures the browser decoder for flac with the stream header", async () => {
    const decoder = new SendspinDecoder(vi.fn(), () => 1);
    await decoder.handleBinaryMessage(
      audioMessage(new Uint8Array([0xff, 0xf8, 1, 2, 3])),
      {
        codec: "flac",
        sample_rate: 48000,
        channels: 2,
        bit_depth: 16,
        codec_header: headerBase64,
      },
      1,
    );
    expect(isConfigSupported).toHaveBeenCalledWith(
      expect.objectContaining({ codec: "flac", sampleRate: 48000 }),
    );
    const config = configure.mock.calls[0]?.[0] as {
      codec: string;
      description: Uint8Array;
    };
    expect(config.codec).toBe("flac");
    expect(Array.from(config.description)).toEqual(Array.from(header));
    expect(decode).toHaveBeenCalledTimes(1);
    const chunk = decode.mock.calls[0]?.[0] as FakeEncodedAudioChunk;
    expect(chunk.init.type).toBe("key");
    expect(chunk.init.timestamp).toBe(123456);
    expect(Array.from(new Uint8Array(chunk.init.data as ArrayBuffer))).toEqual([
      0xff, 0xf8, 1, 2, 3,
    ]);
  });

  it("falls back to decodeAudioData when the browser decoder refuses flac", async () => {
    isConfigSupported.mockResolvedValueOnce({ supported: false, config: {} });
    const logs = vi.spyOn(console, "log").mockImplementation(() => {});
    const decodeAudioData = stubDecodeAudioData();
    const onChunk = vi.fn();
    const decoder = new SendspinDecoder(onChunk, () => 1);
    const format = flac(48000);
    await decoder.handleBinaryMessage(audioMessage(frame), format, 1);
    await decoder.handleBinaryMessage(audioMessage(frame), format, 1);
    // asked once, then never again for this decoder
    expect(isConfigSupported).toHaveBeenCalledTimes(1);
    expect(configure).not.toHaveBeenCalled();
    expect(decode).not.toHaveBeenCalled();
    // the upstream path: stream header prepended to every chunk
    expect(decodeAudioData).toHaveBeenCalledTimes(2);
    expect(
      Array.from(new Uint8Array(decodeAudioData.mock.calls[0][0])),
    ).toEqual([...header, ...frame]);
    expect(onChunk).toHaveBeenCalledTimes(2);
    expect(onChunk.mock.calls[0][0].serverTimeUs).toBe(123456);
    logs.mockRestore();
  });

  it("plays decoder output in any sample format, such as Chrome's s32", async () => {
    const onChunk = vi.fn();
    const decoder = new SendspinDecoder(onChunk, () => 1);
    await decoder.handleBinaryMessage(audioMessage(frame), flac(48000), 1);
    const output = audioData("s32", 48000);
    browserDecoders[0].init.output(output);
    expect(onChunk).toHaveBeenCalledExactlyOnceWith({
      samples: [new Float32Array([0.5, -0.5]), new Float32Array([0.25, -0.25])],
      sampleRate: 48000,
      serverTimeUs: 123456,
      generation: 1,
    });
    expect(output.close).toHaveBeenCalledTimes(1);
  });

  it("falls back to decodeAudioData when the decoder output cannot be read", async () => {
    const warnings = vi.spyOn(console, "warn").mockImplementation(() => {});
    const decodeAudioData = stubDecodeAudioData();
    const onChunk = vi.fn();
    const decoder = new SendspinDecoder(onChunk, () => 1);
    await decoder.handleBinaryMessage(audioMessage(frame), flac(48000), 1);
    const output = audioData("s32", 48000);
    output.copyTo = () => {
      throw new Error("NotSupportedError");
    };
    browserDecoders[0].init.output(output);
    expect(output.close).toHaveBeenCalledTimes(1);
    expect(onChunk).not.toHaveBeenCalled();
    await decoder.handleBinaryMessage(
      audioMessage(frame, 219456n),
      flac(48000),
      1,
    );
    expect(decode).toHaveBeenCalledTimes(1);
    expect(decodeAudioData).toHaveBeenCalledTimes(1);
    expect(onChunk.mock.calls[0][0].serverTimeUs).toBe(219456);
    warnings.mockRestore();
  });

  it("keeps a frame's own sample rate when the stream has already moved on", async () => {
    const onChunk = vi.fn();
    const decoder = new SendspinDecoder(onChunk, () => 1);
    await decoder.handleBinaryMessage(audioMessage(frame), flac(44100), 1);
    // the next track's first chunk, before the last one has come out
    await decoder.handleBinaryMessage(
      audioMessage(frame, 227956n),
      flac(48000),
      1,
    );
    browserDecoders[0].init.output(audioData("f32-planar", 44100));
    browserDecoders[0].init.output(audioData("f32-planar", 48000));
    expect(
      onChunk.mock.calls.map(([c]) => [c.serverTimeUs, c.sampleRate]),
    ).toEqual([
      [123456, 44100],
      [227956, 48000],
    ]);
  });

  it("decodes flac with decodeAudioData after a decoder error", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const decodeAudioData = stubDecodeAudioData();
    const onChunk = vi.fn();
    const decoder = new SendspinDecoder(onChunk, () => 1);
    await decoder.handleBinaryMessage(audioMessage(frame), flac(48000), 1);
    browserDecoders[0].fail();
    await decoder.handleBinaryMessage(
      audioMessage(frame, 219456n),
      flac(48000),
      1,
    );
    expect(browserDecoders).toHaveLength(1);
    expect(decodeAudioData).toHaveBeenCalledTimes(1);
    expect(onChunk.mock.calls[0][0].serverTimeUs).toBe(219456);
    errors.mockRestore();
  });

  it("keeps opus chunk times right after a decoder error", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const onChunk = vi.fn();
    const decoder = new SendspinDecoder(onChunk, () => 1);
    const opus = {
      codec: "opus",
      sample_rate: 48000,
      channels: 2,
      bit_depth: 16,
    };
    await decoder.handleBinaryMessage(audioMessage(frame), opus, 1);
    browserDecoders[0].fail();
    await decoder.handleBinaryMessage(audioMessage(frame, 143456n), opus, 1);
    expect(browserDecoders).toHaveLength(2);
    // an error the replaced decoder reports late leaves the new one alone
    browserDecoders[0].fail();
    browserDecoders[1].init.output(audioData("f32-planar", 48000));
    expect(onChunk.mock.calls.map(([c]) => c.serverTimeUs)).toEqual([143456]);
    errors.mockRestore();
  });

  it("leaves flac without a header to the fallback path", async () => {
    const decoder = new SendspinDecoder(vi.fn(), () => 1);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    await decoder.handleBinaryMessage(
      audioMessage(new Uint8Array([0xff, 0xf8, 1, 2, 3])),
      { codec: "flac", sample_rate: 48000, channels: 2, bit_depth: 16 },
      1,
    );
    expect(configure).not.toHaveBeenCalled();
    expect(decode).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it("still configures opus as before", async () => {
    const decoder = new SendspinDecoder(vi.fn(), () => 1);
    await decoder.handleBinaryMessage(
      audioMessage(new Uint8Array([1, 2, 3])),
      { codec: "opus", sample_rate: 48000, channels: 2, bit_depth: 16 },
      1,
    );
    expect(configure).toHaveBeenCalledWith({
      codec: "opus",
      sampleRate: 48000,
      numberOfChannels: 2,
    });
  });
});
