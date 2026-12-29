// A SOAP CSMS that keeps the whole envelopes in its trace, as JSONL.
//
//   node --conditions=@open-ocpp-trace/source examples/soap-trace.ts > trace.jsonl
//
// `content: "raw"` keeps personal data: the application chooses it twice,
// on the endpoint and here. The station posts to the CSMS in process; a real
// one goes through the HTTP server of the application.
import process from "node:process";
import { fileURLToPath } from "node:url";

import { call, onCall, onEvent } from "@open-ocpp-stack/ocpp-ts/rpc";
import {
  createSoapCsms,
  createSoapStation,
  defineSoapOffer,
} from "@open-ocpp-stack/ocpp-ts-soap/transport";
import type { TraceRecord } from "@open-ocpp-trace/core";
import { writeRecords } from "@open-ocpp-trace/jsonl/writer";
import type { LineSink } from "@open-ocpp-trace/jsonl/writer";
import { traceMessage } from "@open-ocpp-trace/ocpp-ts";

const bodyOf = (text: string) => new Blob([text]).stream() as ReadableStream<Uint8Array>;

/** Runs a short session and writes its trace. Returns the number of records. */
export async function run(sink: LineSink): Promise<number> {
  const csms = createSoapCsms({
    offers: [defineSoapOffer()],
    observation: "raw",
    // For this example only: a real CSMS checks each of them.
    authenticate: () => ({}),
    authorizeIdentity: () => true,
    acceptCallback: () => false,
    onSession: (session) => {
      onCall(session, "BootNotification", () => ({
        status: "Accepted",
        currentTime: new Date().toISOString(),
        interval: 300,
      }));
    },
  });
  const records: TraceRecord[] = [];
  onEvent(csms.endpoint, "message-observed", (event) => {
    const traced = traceMessage(
      event,
      { role: "csms", binding: "soap", version: "1.6" },
      { content: "raw" },
    );
    if (traced.ok) records.push(traced.record);
    else console.error(`not traced: ${traced.reason}`);
  });

  const { session: station } = createSoapStation({
    offers: [defineSoapOffer()],
    identity: "CP-001",
    csmsUrl: "https://csms.example.com/ocpp",
    authenticate: () => true,
    fetch: async (_url, { method, headers, body }) => {
      const answer = await csms.handle({
        method,
        headers: new Headers(headers),
        body: bodyOf(body),
      });
      return {
        status: answer.status,
        headers: new Headers(answer.headers),
        body: bodyOf(answer.body ?? ""),
      };
    },
  });
  await call(station, "BootNotification", {
    chargePointVendor: "Example",
    chargePointModel: "Simulator",
  });
  // No handler: the CSMS answers with a Fault.
  await call(station, "Heartbeat", {});
  csms.close();
  return writeRecords(records, sink);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await run({ write: (line) => void process.stdout.write(line) });
}
