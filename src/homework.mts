// Keeps a second copy of the homework check marks in git. Devices sync ticks live through the ticks
// Worker (worker/ticks.mjs, which itself stores them on the ticks branch; encrypted per child, see public/tasks.js). Each workflow run reads every child's channel with the
// access in the parent bundle, merges it into state/homework.enc (sealed with DASH_PASSWORD), and, if
// git holds ticks the service lost, writes them back. Nothing readable is committed or logged.
import { seal, open, type Box } from "./crypto.mts";

const KEEP_MS = 90 * 86400000;   // same rule as the devices: drop finished items after 90 days

export type Entry = { done: boolean; time: number; uid?: string; value?: string };
export type State = Record<string, Entry>;
export type Access = { token: string; key: string };
export type Backup = { v: 1; kids: Record<string, State> };
type Row = { revision: number; payload: string | null };
type Fetch = (url: string, init: RequestInit) => Promise<Response>;

const { subtle } = globalThis.crypto;
const aad = (kid: string) => new TextEncoder().encode("ourday/task/v1/" + kid);
const childKey = (a: Access) => subtle.importKey("raw", Buffer.from(a.key, "base64"), "AES-GCM", false, ["encrypt", "decrypt"]);

// Same payload format as public/tasks.js: base64(iv || AES-GCM(JSON)), bound to the child id.
export async function openPayload(payload: string | null, kid: string, a: Access): Promise<State> {
  if (!payload) return {};
  const bytes = Buffer.from(payload, "base64");
  const data = await subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12), additionalData: aad(kid) }, await childKey(a), bytes.subarray(12));
  return clean(JSON.parse(new TextDecoder().decode(data)));
}
export async function sealPayload(state: State, kid: string, a: Access) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = await subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad(kid) }, await childKey(a), new TextEncoder().encode(JSON.stringify(state)));
  return Buffer.concat([iv, new Uint8Array(ct)]).toString("base64");
}

export function clean(raw: unknown): State {
  const out: State = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [id, e] of Object.entries(raw as Record<string, any>)) {
    if (e && typeof e.done === "boolean" && Number.isFinite(e.time)) out[id] = { done: e.done, time: e.time, ...(typeof e.uid === "string" ? { uid: e.uid } : {}),
      ...(typeof e.value === "string" ? { value: e.value.slice(0, 40) } : {}) };
  }
  return out;
}

// Last write wins per item, with the devices' tie-break (time, then uid).
const newer = (a: Entry, b?: Entry) => !b || a.time > b.time || (a.time === b.time && (a.uid ?? "") > (b.uid ?? ""));
export function merge(base: State, incoming: State) {
  const out = { ...base };
  for (const [id, e] of Object.entries(incoming)) if (newer(e, out[id])) out[id] = e;
  return out;
}
export function prune(state: State, valid: (id: string) => boolean, now = Date.now()) {
  return Object.fromEntries(Object.entries(state).filter(([id, e]) => valid(id) || e.time >= now - KEEP_MS));
}
const sorted = (s: State) => JSON.stringify(Object.keys(s).sort().map(k => [k, s[k]]));
export const same = (a: State, b: State) => sorted(a) === sorted(b);

async function call(fetchFn: Fetch, url: string, origin: string, body: object): Promise<Row & { conflict?: boolean }> {
  const r = await fetchFn(url, { method: "POST", headers: { "content-type": "text/plain;charset=UTF-8", origin },
    body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  if (!r.ok && r.status !== 409) throw new Why("http " + r.status);
  const row = await r.json().catch(() => { throw new Why("reply not json"); });
  if (!Number.isSafeInteger(row.revision) || (row.revision && !row.payload)) throw new Why("reply shape");
  return { revision: row.revision, payload: row.payload ?? null, conflict: r.status === 409 };
}

// A short, safe reason for a failed child (status code or stage), never data or tokens.
class Why extends Error {}
const reason = (e: unknown) => e instanceof Why ? e.message : (e as any)?.name === "TimeoutError" ? "timeout" : (e as any)?.name === "OperationError" ? "decrypt" : (e as any)?.name === "SyntaxError" ? "decrypt" : "network" + (/^[A-Z_]{3,40}$/.test((e as any)?.cause?.code ?? "") ? " " + (e as any).cause.code : "");

export type KidResult = "saved" | "unchanged" | "restored" | "conflict" | "error";

// One run: read each child's channel, fold it into the git copy, and give back ticks the service lost.
export async function backupTicks(opts: {
  backup: Backup; tasks: Record<string, Access> | undefined; valid: (kid: string, id: string) => boolean;
  url: string; fetch?: Fetch; origin?: string; now?: number;
}) {
  const { tasks = {}, valid, fetch: fetchFn = fetch, url, origin = "https://localhost", now = Date.now() } = opts;
  const kids: Record<string, State> = { ...opts.backup.kids };
  const results: Record<string, KidResult> = {}, reasons: Record<string, string> = {};
  for (const [kid, access] of Object.entries(tasks)) {
    try {
      const row = await call(fetchFn, url, origin, { token: access.token });
      const remote = await openPayload(row.payload, kid, access);
      const stored = kids[kid] ?? {};
      const merged = prune(merge(stored, remote), id => valid(kid, id), now);
      // Write back only when git adds something the service lacks (a lost or emptied channel).
      const missing = Object.entries(merged).some(([id, e]) => newer(e, remote[id]));
      let result: KidResult = same(merged, stored) ? "unchanged" : "saved";
      if (missing) {
        const put = await call(fetchFn, url, origin, { token: access.token, revision: row.revision, payload: await sealPayload(merged, kid, access) });
        result = put.conflict ? "conflict" : "restored";   // on a clash a device just wrote; the next run tries again
      }
      kids[kid] = merged;
      results[kid] = result;
    } catch (e) {
      results[kid] = "error";   // keep the git copy as it was
      reasons[kid] = reason(e);
    }
  }
  return { backup: { v: 1 as const, kids }, results, reasons };
}

export async function readBackup(box: Box | null, password: string): Promise<Backup> {
  if (!box) return { v: 1, kids: {} };
  const data = await open(box, password);
  const kids: Record<string, State> = {};
  for (const [kid, s] of Object.entries(data?.kids ?? {})) kids[kid] = clean(s);
  return { v: 1, kids };
}
export const backupChanged = (a: Backup, b: Backup) =>
  [...new Set([...Object.keys(a.kids), ...Object.keys(b.kids)])].some(k => !same(a.kids[k] ?? {}, b.kids[k] ?? {}));
export const sealBackup = (b: Backup, password: string) => seal(b, password);
