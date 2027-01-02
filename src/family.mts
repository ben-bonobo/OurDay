import { randomBytes, createHmac } from "node:crypto";
import { seal, type Box } from "./crypto.mts";

// Keep the existing outer box readable by installed clients. Only the encrypted
// parent payload holds the random invitation secrets. Reuse them across syncs.
// Forget the invitation of one child (or both), so the next seal issues a new link and the old one stops opening.
// "both" (or "all") means every child that has a link.
export function rotateInvites(meta: Record<string, any>, which: string) {
  const have = Object.keys(meta.invites ?? {});
  const ids = which === "both" || which === "all" ? have : have.includes(which) ? [which] : [];
  for (const id of ids) if (meta.invites) delete meta.invites[id];
  return ids;
}

// Family settings (family setup and family dates, chosen in ⚙): parent devices only, from the parent-only secret.
export function familyChannel(meta: Record<string, any>) {
  meta.inboxSecret ??= randomBytes(32).toString("base64url");
  return meta.family = {
    token: createHmac("sha256", meta.inboxSecret).update("ourday/family-auth/v1").digest("hex"),
    key: createHmac("sha256", meta.inboxSecret).update("ourday/family-data/v1").digest("base64"),
  };
}

export async function sealFamily(bundle: { docs: Record<string, any>; meta: Record<string, any> }, password: string, salt?: string) {
  const views: Record<string, Box> = {};
  const invites = bundle.meta.invites ??= {};
  const tasks: Record<string, {token:string;key:string}> = {};
  bundle.meta.tasks = tasks;
  // Personal looks (icon, colour, effects): one channel per child, derived from that child's link, and one
  // shared by the parents. A child's link carries only its own, so a child can never change a sibling's look.
  const looks: Record<string, {token:string;key:string}> = {};
  bundle.meta.looks = looks;
  const channel = (secret: string, what: string) => ({
    token: createHmac("sha256", secret).update(`ourday/${what}-auth/v1`).digest("hex"),
    key: createHmac("sha256", secret).update(`ourday/${what}-data/v1`).digest("base64"),
  });
  const snap = bundle.docs["snap/current"];
  const ids = (snap?.kids ?? []).map((k: any) => k.id).filter((id: unknown) => typeof id === "string" && /^[a-z][a-z0-9]{0,15}$/.test(id));
  for (const id of Object.keys(invites)) if (!ids.includes(id)) delete invites[id];
  for (const id of ids) {
    const kid = snap.kids.find((k: any) => k.id === id);
    const { v, source, status, updatedAt, bells, holidays, custody, parents, cycle } = snap;
    const { name, cls, tt, dated, g, grades } = kid;
    // The child sees the parents' icons and colours (copied at each sync) and its own look, never the sibling's.
    const shown = snap.looks ? { dad: snap.looks.dad, mom: snap.looks.mom, [id]: snap.looks[id] } : undefined;
    const child = { v, source, status, updatedAt, bells, holidays, custody, ...(parents ? { parents } : {}), ...(cycle ? { cycle } : {}), birthdays: snap.birthdays, ...(shown ? { looks: shown } : {}), kids: [{ id, name, cls, tt, dated, ...(g ? { g } : {}), ...(grades ? { grades } : {}) }], ...(snap.family ? { family: { kids: (snap.family.kids ?? []).filter((k: any) => k.id === id) } } : {}) };
    const secret = invites[id]?.secret ?? randomBytes(32).toString("base64url");
    const access = tasks[id] = {
      token: createHmac("sha256", secret).update("ourday/task-auth/v1").digest("hex"),
      key: createHmac("sha256", secret).update("ourday/task-data/v1").digest("base64"),
    };
    const look = looks[id] = channel(secret, "look");
    views[id] = await seal({ docs: { "snap/current": child }, collections: {}, meta: { tasks: { [id]: access }, looks: { [id]: look }, ...(bundle.meta.tasksUrl ? { tasksUrl: bundle.meta.tasksUrl } : {}) } }, secret, invites[id]?.salt);
    invites[id] = { secret, salt: views[id].salt };
  }
  // Inbox read status channel: parent devices only. Its secret lives only in the parent payload.
  bundle.meta.inboxSecret ??= randomBytes(32).toString("base64url");
  bundle.meta.inbox = {
    token: createHmac("sha256", bundle.meta.inboxSecret).update("ourday/inbox-auth/v1").digest("hex"),
    key: createHmac("sha256", bundle.meta.inboxSecret).update("ourday/inbox-data/v1").digest("base64"),
  };
  // Teacher chat (worker/chat.mjs): parent devices only. Kid views never get this token.
  bundle.meta.chatSecret ??= randomBytes(32).toString("base64url");
  bundle.meta.chat = { token: createHmac("sha256", bundle.meta.chatSecret).update("ourday/chat-auth/v1").digest("hex") };
  // The parents' looks share the parent-only secret, so only the parent page can change them.
  looks.parents = channel(bundle.meta.inboxSecret, "parent-look");
  familyChannel(bundle.meta);
  return { ...await seal(bundle, password, salt), views };
}
