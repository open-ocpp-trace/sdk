import { createWireInspector } from "@open-ocpp-stack/ocpp-ts/wire";
import type {
  WireContext,
  WireInspectorOptions,
  WireObservation,
} from "@open-ocpp-stack/ocpp-ts/wire";
import { describe, expect, it } from "vite-plus/test";

import { traceObservation } from "../src/index.ts";
import { recordOf } from "./support/fidelity.ts";

const RAW = { content: "raw" } as const;
const TEXT = '[2,"m1","Authorize",{"idTag":"SECRET"}]';

function observe(
  raw: string,
  options: WireInspectorOptions = {},
  context: Partial<WireContext> = {},
): WireObservation {
  const seen: WireObservation[] = [];
  createWireInspector({
    ...options,
    onObservation: (observation) => void seen.push(observation),
  }).observe(raw, { direction: "station-to-csms", version: "1.6", ...context });
  return seen[0]!;
}

describe("traceObservation", () => {
  it("copies nothing of the connection but the station", () => {
    const connection = { chargePointId: "CP-1", authorization: "SECRET" };
    const record = recordOf(traceObservation(observe(TEXT, {}, { connection }), RAW));
    expect(record.chargePointId).toBe("CP-1");
    expect(JSON.stringify(record)).not.toContain("SECRET");
    const numeric = observe(TEXT, {}, { connection: { chargePointId: 1 } });
    expect(recordOf(traceObservation(numeric))).not.toHaveProperty("chargePointId");
  });

  it.each(["raw", "decoded"] as const)("leaves out by default a %s capture", (capture) => {
    const observation = observe(TEXT, { capture });
    expect(JSON.stringify(traceObservation(observation))).not.toContain("SECRET");
    expect(recordOf(traceObservation(observation, RAW))).toMatchObject({
      raw: TEXT,
      payload: { idTag: "SECRET" },
    });
  });

  it("leaves out a text that is not the whole one received", () => {
    const truncated = observe(TEXT, { capture: "raw", maxRawLength: 10 });
    const lossy = observe(TEXT, { capture: "decoded" }, { encoding: "lossy-binary" });
    for (const [observation, meta] of [
      [truncated, { truncated: true }],
      [lossy, { encoding: "lossy-binary" }],
    ] as const) {
      const record = recordOf(traceObservation(observation, RAW));
      expect(record).toMatchObject({ action: "Authorize", meta: { ocppTs: meta } });
      expect(record).not.toHaveProperty("raw");
      expect(record).not.toHaveProperty("payload");
    }
  });

  it.each(["raw", "decoded"] as const)("tells why a frame has no record, from %s", (capture) => {
    const reasonOf = (text: string) => traceObservation(observe(text, { capture }), RAW);
    expect(reasonOf("not json")).toEqual({ ok: false, reason: "unknown-message-type" });
    expect(reasonOf('[3,"m1",{},{}]')).toEqual({ ok: false, reason: "malformed-frame" });
    const send = observe('[6,"m1","NotifyPeriodicEventStream",{}]', {}, { version: "2.1" });
    expect(traceObservation(send)).toEqual({ ok: false, reason: "unsupported-message-type" });
  });

  it("keeps the frame that the codec refuses and that the format can hold", () => {
    const error = observe('[4,"m1","GenericError","boom"]', { capture: "decoded" });
    expect(recordOf(traceObservation(error, RAW))).toMatchObject({
      error: { code: "GenericError", description: "boom" },
      meta: { ocppTs: { observer: "relay", diagnostic: "invalid-arity" } },
    });
    const id = "i".repeat(40);
    const long = observe(JSON.stringify([2, id, "Heartbeat", {}]), { capture: "raw" });
    expect(recordOf(traceObservation(long, RAW)).messageId).toBe(id);
    // The codec tells no action of a frame that it refuses.
    expect(traceObservation(long)).toEqual({ ok: false, reason: "unknown-action" });
  });

  it("knows what the inspector cuts, at its own bounds", () => {
    const action = observe(JSON.stringify([2, "m1", "A".repeat(65), {}]));
    expect(traceObservation(action)).toEqual({ ok: false, reason: "unknown-action" });
    const code = observe(JSON.stringify([4, "m1", "E".repeat(65), "", {}]));
    expect(recordOf(traceObservation(code))).toMatchObject({ error: {} });
    const id = observe(JSON.stringify([3, "i".repeat(37), {}]));
    expect(recordOf(traceObservation(id))).not.toHaveProperty("messageId");
  });
});
