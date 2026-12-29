import { createCsms, defineOffer, onEvent, type EndpointEvent } from "@open-ocpp-stack/ocpp-ts";
import { acceptMemory, createMemoryLink } from "@open-ocpp-stack/ocpp-ts/transports/memory";
import { schemas as v21 } from "@open-ocpp-stack/ocpp-ts/validation/v21";
import { boundText } from "@open-ocpp-stack/ocpp-ts/wire";
import { describe, expect, it } from "vite-plus/test";

import { traceMessage, type ObservedMessage, type TraceSource } from "../src/index.ts";
import { recordOf } from "./support/fidelity.ts";

const RAW = { content: "raw" } as const;
const JSON_CSMS: TraceSource = { role: "csms", binding: "json", version: "1.6" };
const SOAP_CSMS: TraceSource = { role: "csms", binding: "soap", version: "1.6" };

const event = (fields: Partial<ObservedMessage> = {}): ObservedMessage => ({
  type: "message-observed",
  sequence: 1,
  at: "2026-01-01T00:00:00.000Z",
  direction: "incoming",
  messageType: 2,
  messageId: "m1",
  action: "Authorize",
  verdict: { kind: "valid" },
  ...fields,
});
const incoming = (raw: string, fields: Partial<ObservedMessage> = {}) => event({ raw, ...fields });

/** What a CSMS that keeps the texts tells of each text that a station sends. */
async function observed(texts: readonly string[]): Promise<EndpointEvent[]> {
  const csmses = createCsms({
    offers: [defineOffer({ version: "2.1", binding: "json", schemas: v21 })],
    observation: "raw",
  });
  const seen: EndpointEvent[] = [];
  for (const type of ["session-opened", "message-observed", "session-ended"] as const) {
    onEvent(csmses, type, (told) => void seen.push(told));
  }
  const link = createMemoryLink();
  const accepted = acceptMemory(csmses, link, { identity: "CP-001", version: "2.1" });
  if (!accepted.ok) throw new Error("no session");
  link.station.subscribe({ message: () => {}, closed: () => {} });
  for (const text of texts) await link.station.write(text);
  await new Promise((resolve) => setTimeout(resolve, 5));
  link.station.close();
  return seen;
}

describe("traceMessage", () => {
  it.each([
    ["station", "outgoing", "cp-to-csms"],
    ["station", "incoming", "csms-to-cp"],
    ["csms", "outgoing", "csms-to-cp"],
    ["csms", "incoming", "cp-to-csms"],
  ] as const)("maps what a %s observes as %s to %s", (role, direction, expected) => {
    const record = recordOf(traceMessage(event({ direction }), { role, binding: "json" }));
    expect(record.direction).toBe(expected);
    expect(record).not.toHaveProperty("ocppVersion");
  });

  it("takes the station from the event of an endpoint, else from the source", () => {
    const source = { ...JSON_CSMS, identity: "CP-SOURCE" };
    expect(recordOf(traceMessage(event(), source)).chargePointId).toBe("CP-SOURCE");
    expect(recordOf(traceMessage(event({ identity: "CP-1" }), source)).chargePointId).toBe("CP-1");
    expect(recordOf(traceMessage(event(), JSON_CSMS))).not.toHaveProperty("chargePointId");
  });

  it("leaves out by default all the content that the event carries", () => {
    const failure = {
      version: "1.6",
      action: "Authorize",
      kind: "request",
      diagnostics: [{ instancePath: "/SECRET", keyword: "additionalProperties" }],
    };
    const told = [
      incoming('[2,"m1","Authorize",{"idTag":"SECRET","connectorId":7}]', {
        verdict: { kind: "tolerated", failure } as never,
      }),
      incoming('[4,"m1","GenericError","SECRET",{"a":"SECRET"}]', {
        messageType: 4,
        errorCode: "GenericError",
      }),
    ].map((message) => recordOf(traceMessage(message, JSON_CSMS)));
    expect(JSON.stringify(told)).not.toMatch(/SECRET|raw|payload|connectorId|description/);
    expect(told[1]).toMatchObject({ error: { code: "GenericError" } });
    const soap = event({ raw: "<SECRET/>", payload: { idTag: "SECRET" } });
    expect(JSON.stringify(traceMessage(soap, SOAP_CSMS))).not.toContain("SECRET");
  });

  it("keeps the whole message when asked", () => {
    const raw = '[4,"m1","GenericError","Down",{"a":1}]';
    const message = incoming(raw, { messageType: 4, errorCode: "GenericError" });
    expect(recordOf(traceMessage(message, JSON_CSMS, RAW))).toMatchObject({
      raw,
      action: "Authorize",
      error: { code: "GenericError", description: "Down", details: { a: 1 } },
    });
  });

  it("says who observed the message, and the verdict of the session", () => {
    const failure = { diagnostics: [{ instancePath: "/a" }] };
    const verdict = { kind: "refused", reason: "invalid-payload", code: "X", failure } as never;
    const message = event({ verdict, connectionId: "c1", endpointSequence: 9 });
    const meta = (options = {}) =>
      recordOf(traceMessage(message, JSON_CSMS, options)).meta?.ocppTs as Record<string, unknown>;
    expect(meta()).toEqual({
      observer: "csms",
      direction: "incoming",
      verdict: { kind: "refused", reason: "invalid-payload", code: "X" },
      sequence: 1,
      endpointSequence: 9,
      connectionId: "c1",
    });
    expect(meta(RAW).verdict).toEqual({
      kind: "refused",
      reason: "invalid-payload",
      code: "X",
      failure,
    });
  });

  it.each([
    [{ connectorId: 0 }, 0],
    [{ evse: { id: 1, connectorId: 2 } }, 2],
    [{ connectorId: -1 }, undefined],
    [{ connectorId: "1" }, undefined],
    [{ evse: null }, undefined],
    [null, undefined],
  ])("reads the connector of a CALL with %j", (payload, connectorId) => {
    const message = incoming(JSON.stringify([2, "m1", "Any", payload]));
    expect(recordOf(traceMessage(message, JSON_CSMS, RAW)).connectorId).toBe(connectorId);
  });

  it("does not read the connector of a response", () => {
    const message = incoming('[3,"m1",{"connectorId":1}]', { messageType: 3 });
    expect(recordOf(traceMessage(message, JSON_CSMS, RAW))).not.toHaveProperty("connectorId");
  });

  it("keeps no string that ocpp-ts cut, and takes it from the text when it can", () => {
    const id = "i".repeat(40);
    const action = "A".repeat(70);
    const cut = {
      messageId: boundText(id, 36),
      action: boundText(action, 64),
      errorCode: boundText("E".repeat(70), 64),
    };
    expect(traceMessage(event(cut), JSON_CSMS)).toEqual({ ok: false, reason: "unknown-action" });
    const reply = recordOf(traceMessage(event({ ...cut, messageType: 4 }), JSON_CSMS));
    expect(reply).toMatchObject({ messageType: "CALLERROR", error: {} });
    expect(reply).not.toHaveProperty("messageId");
    expect(reply).not.toHaveProperty("action");
    const text = incoming(JSON.stringify([2, id, action, {}]), cut);
    expect(recordOf(traceMessage(text, JSON_CSMS, RAW))).toMatchObject({ messageId: id, action });
    // Within the bound, a string may end as a cut one does.
    expect(recordOf(traceMessage(event({ messageId: "a…" }), JSON_CSMS)).messageId).toBe("a…");
  });

  it.each([
    ['["2","m1","Authorize",{}]', "malformed-frame"],
    ['[2,"m1","Authorize"]', "malformed-frame"],
    ['[2,"m1","Authorize",{},1]', "malformed-frame"],
    ['[2,"m1",7,{}]', "malformed-frame"],
    ['[2,1,"Authorize",{}]', "malformed-frame"],
    ['[3,"m1",{},{}]', "malformed-frame"],
    ['[4,"m1","GenericError"]', "malformed-frame"],
    ['[4,"m1","GenericError",null,{}]', "malformed-frame"],
    ['[4,"m1","GenericError","",{},1]', "malformed-frame"],
    ["{}", "malformed-frame"],
    ["[2,", "malformed-frame"],
    ['[2,"m1",{},"Reset-Signed",{"payload":"x"}]', "signed-call"],
    ['[6,"m1","NotifyPeriodicEventStream",{}]', "unsupported-message-type"],
  ])("does not hold %s, which a record could not match", (raw, reason) => {
    expect(traceMessage(incoming(raw), JSON_CSMS, RAW)).toEqual({ ok: false, reason });
    // Without the text, what ocpp-ts told of the message is still a record.
    expect(traceMessage(incoming(raw), JSON_CSMS).ok).toBe(true);
  });

  it("holds a CALLERROR without details, and a null payload", () => {
    const error = incoming('[4,"m1","GenericError","boom"]', { messageType: 4 });
    expect(recordOf(traceMessage(error, JSON_CSMS, RAW))).toMatchObject({
      error: { code: "GenericError", description: "boom" },
    });
    const call = incoming('[2,"m1","Heartbeat",null]');
    expect(recordOf(traceMessage(call, JSON_CSMS, RAW))).toMatchObject({ payload: null });
  });

  it("correlates SOAP messages by the ids of their envelopes", () => {
    const addressing = { messageId: "urn:reply", relatesTo: "urn:request" };
    const id = (fields: Partial<ObservedMessage>) =>
      recordOf(traceMessage(event(fields), SOAP_CSMS)).messageId;
    expect(id({ addressing: { messageId: "urn:request" } })).toBe("urn:request");
    expect(id({ addressing, messageType: 3 })).toBe("urn:request");
    expect(id({ addressing, messageType: 4 })).toBe("urn:request");
    expect(id({})).toBeUndefined();
    expect(id({ addressing: { messageId: boundText("u".repeat(600), 512) } })).toBeUndefined();
    const { meta } = recordOf(traceMessage(event({ addressing }), SOAP_CSMS));
    expect(meta).toMatchObject({ ocppTs: { exchangeId: "m1" } });
  });

  it("writes no record for what is no message of the format", async () => {
    const events = await observed([
      '[6,"s1","NotifyPeriodicEventStream",{"id":1,"pending":0,"basetime":"2026-01-01T00:00:00Z","data":[]}]',
      '[5,"e1","GenericError","",{}]',
      "not json",
      '[2,"b1","Heartbeat",{}]',
    ]);
    // An untyped caller may give every event of an endpoint.
    const traced = events.map((told) => ({
      type: told.type,
      result: traceMessage(told as ObservedMessage, { ...JSON_CSMS, version: "2.1" }, RAW),
    }));
    const refused = (type: string, reason: string) => ({ type, result: { ok: false, reason } });
    expect(traced[0]).toEqual(refused("session-opened", "not-a-message"));
    expect(traced.at(-1)).toEqual(refused("session-ended", "not-a-message"));
    expect(traced).toContainEqual(refused("message-observed", "unsupported-message-type"));
    expect(traced).toContainEqual(refused("message-observed", "unknown-message-type"));
    const records = traced.flatMap(({ result }) => (result.ok ? [recordOf(result)] : []));
    expect(records.filter(({ messageType }) => messageType === "CALL")).toMatchObject([
      { chargePointId: "CP-001", messageId: "b1", action: "Heartbeat" },
    ]);
  });

  it("refuses options and a source that are not valid", () => {
    const options = { content: "full" } as never;
    expect(() => traceMessage(event(), JSON_CSMS, options)).toThrow(TypeError);
    expect(() => traceMessage(event(), { ...JSON_CSMS, role: "cp" as never })).toThrow(TypeError);
    expect(() => traceMessage(event(), { ...JSON_CSMS, binding: "ws" as never })).toThrow(
      TypeError,
    );
  });
});
