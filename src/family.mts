import { randomBytes } from "node:crypto";
import { seal, type Box } from "./crypto.mts";

// Keep the existing outer box readable by installed clients. Only the encrypted
// parent payload holds the random invitation secrets. Reuse them across syncs.
export async function sealFamily(bundle: { docs: Record<string, any>; meta: Record<string, any> }, password: string, salt?: string) {
  const views: Record<string, Box> = {};
  const invites = bundle.meta.invites ??= {};
  const snap = bundle.docs["snap/current"];
  for (const id of ["gil", "libby"]) {
    const kid = snap?.kids?.find((k: any) => k.id === id);
    if (!kid) { delete invites[id]; continue; }
    const { v, source, status, updatedAt, bells, holidays } = snap;
    const { name, cls, tt, dated } = kid;
    const child = { v, source, status, updatedAt, bells, holidays, birthdays: snap.birthdays, kids: [{ id, name, cls, tt, dated }] };
    const secret = invites[id]?.secret ?? randomBytes(32).toString("base64url");
    views[id] = await seal({ docs: { "snap/current": child }, collections: {}, meta: {} }, secret, invites[id]?.salt);
    invites[id] = { secret, salt: views[id].salt };
  }
  return { ...await seal(bundle, password, salt), views };
}
