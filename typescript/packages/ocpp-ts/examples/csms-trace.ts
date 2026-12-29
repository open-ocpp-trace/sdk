// A CSMS that writes the trace of its sessions as JSONL, metadata only.
//
//   node --conditions=@open-ocpp-trace/source examples/csms-trace.ts > trace.jsonl
//
// The station runs in the same process, over the memory transport of ocpp-ts:
// a real CSMS gives the same `csms` endpoint to `listenWebSocket`.
import process from "node:process";
import { fileURLToPath } from "node:url";

import {
  call,
  connectMemory,
  createCsms,
  createStation,
  defineOffer,
  events,
  onCall,
} from "@open-ocpp-stack/ocpp-ts";
import type { EndpointEvent } from "@open-ocpp-stack/ocpp-ts";
import { schemas } from "@open-ocpp-stack/ocpp-ts/validation/v16";
import type { TraceRecord } from "@open-ocpp-trace/core";
import { writeRecords } from "@open-ocpp-trace/jsonl/writer";
import type { LineSink } from "@open-ocpp-trace/jsonl/writer";
import { traceMessage } from "@open-ocpp-trace/ocpp-ts";

type Observed = Extract<EndpointEvent, { type: "message-observed" }>;

const offers = [defineOffer({ version: "1.6", binding: "json", schemas })] as const;
const source = { role: "csms", binding: "json", version: "1.6" } as const;

/** The records of a stream, until `ended`. What cannot be traced is told, not invented. */
async function* records(
  observed: AsyncIterable<Observed>,
  ended: (event: Observed) => boolean,
): AsyncGenerator<TraceRecord> {
  for await (const event of observed) {
    const traced = traceMessage(event, source);
    if (traced.ok) yield traced.record;
    else console.error(`not traced: ${traced.reason}`);
    if (ended(event)) return;
  }
}

/** Runs a short session and writes its trace. Returns the number of records. */
export async function run(sink: LineSink): Promise<number> {
  const stations = createStation({ offers });
  const csmses = createCsms({ offers, observation: "metadata" });

  // The buffer belongs to the application: bounded, it drops events rather
  // than slow the sessions down, and `dropped` counts them.
  const observed = events(csmses, { buffer: 1024, types: ["message-observed"] });
  const written = writeRecords(
    records(observed, ({ action, messageType }) => action === "Reset" && messageType === 3),
    sink,
  );

  const connection = connectMemory(stations, csmses, { identity: "CP-001" });
  if (!connection.ok) throw new Error(connection.error.kind);
  const { station, csms } = connection.value;
  onCall(csms, "BootNotification", () => ({
    status: "Accepted",
    currentTime: new Date().toISOString(),
    interval: 300,
  }));
  onCall(station, "Reset", () => ({ status: "Accepted" }));

  await call(station, "BootNotification", {
    chargePointVendor: "Example",
    chargePointModel: "Simulator",
  });
  // No handler: the CSMS answers with a CALLERROR.
  await call(station, "Authorize", { idTag: "TAG-1" });
  await call(csms, "Reset", { type: "Soft" });

  const count = await written;
  if (observed.dropped > 0) console.error(`${observed.dropped} messages dropped`);
  return count;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await run({ write: (line) => void process.stdout.write(line) });
}
