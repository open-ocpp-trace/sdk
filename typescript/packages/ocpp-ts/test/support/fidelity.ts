import type { TraceRecord } from "@open-ocpp-trace/core";
import { assertRecord } from "@open-ocpp-trace/core";
import { expect } from "vite-plus/test";

import type { TraceResult } from "../../src/index.ts";

/** The record of a result, after the checks that every producer owes to the format. */
export function recordOf(result: TraceResult): TraceRecord {
  if (!result.ok) throw new Error(`not traced: ${result.reason}`);
  const record = assertRecord(JSON.parse(JSON.stringify(result.record)));
  // Nothing is lost or changed by JSON: no `undefined`, no exotic value.
  expect(record).toStrictEqual(result.record);
  expectRawFidelity(record);
  return record;
}

/**
 * The producer rule on `raw` of the specification's `conformance/README.md`,
 * for an OCPP-J record: the text decodes to exactly what the record holds.
 */
function expectRawFidelity(record: TraceRecord): void {
  if (record.raw === undefined || record.transport !== "json") return;
  const frame: unknown = JSON.parse(record.raw);
  const { messageType, messageId, action, payload } = record;
  if (messageType === "CALL") expect(frame).toEqual([2, messageId, action, payload]);
  else if (messageType === "CALLRESULT") expect(frame).toEqual([3, messageId, payload]);
  else {
    const { code, description, details } = record.error;
    const rest = "details" in record.error ? [details] : [];
    expect(frame).toEqual([4, messageId, code, description, ...rest]);
  }
}
