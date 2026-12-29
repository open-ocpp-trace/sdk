// Producer conformance: the frames of every pinned fixture, observed again
// through the wire inspector of ocpp-ts, give back the records of the fixture.

import { createWireInspector } from "@open-ocpp-stack/ocpp-ts/wire";
import type { WireObservation } from "@open-ocpp-stack/ocpp-ts/wire";
import type { TraceRecord } from "@open-ocpp-trace/core";
import { describe, expect, it } from "vite-plus/test";

import { fixtureTraces, readCorpusFile } from "../../core/test/support/corpus.ts";
import { consumerView } from "../../jsonl/test/conformance/consumer-view.ts";
import { traceObservation } from "../src/index.ts";
import { recordOf } from "./support/fidelity.ts";

const FIXTURES = fixtureTraces();

/** What a relay that carried the frame of `record` would have observed. */
function observe(record: TraceRecord, capture: "raw" | "decoded" | "metadata"): WireObservation {
  const seen: WireObservation[] = [];
  createWireInspector({
    capture,
    now: () => new Date(record.timestamp),
    onObservation: (observation) => void seen.push(observation),
  }).observe(record.raw!, {
    direction: record.direction === "cp-to-csms" ? "station-to-csms" : "csms-to-station",
    version: record.ocppVersion as "1.6",
    connection: { chargePointId: record.chargePointId },
  });
  return seen[0]!;
}

describe("the frames of the conformance corpus, observed again", () => {
  it("has fixtures", () => {
    expect(FIXTURES.length).toBeGreaterThan(0);
  });

  describe.each(FIXTURES.map((fixture) => [fixture.name, fixture] as const))("%s", (_, fixture) => {
    const originals = fixture.lines.map(({ text }) => JSON.parse(text) as TraceRecord);
    const expected: unknown = JSON.parse(
      readCorpusFile(fixture.path.replace(/trace\.jsonl$/, "expected.json")),
    );

    it.each(["raw", "decoded"] as const)("gives the same records from a %s capture", (capture) => {
      const records = originals.map((original) =>
        recordOf(traceObservation(observe(original, capture), { content: "raw" })),
      );
      const without = records.map(({ meta: _meta, ...record }) => record);
      expect(without).toStrictEqual(originals);
      expect(consumerView(records)).toStrictEqual(expected);
    });

    it("gives the same consumer view without any content", () => {
      const records = originals.map((original) =>
        recordOf(traceObservation(observe(original, "metadata"))),
      );
      expect(consumerView(records)).toStrictEqual(expected);
    });
  });
});
