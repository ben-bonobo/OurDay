import { generateKeyPairSync, privateDecrypt } from "node:crypto";
import { seal, open, type Box } from "./crypto.mts";

type Keys = { publicKey: string; locked: Box };
export async function createKeys(password: string): Promise<Keys> {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 3072,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  return { publicKey, locked: await seal(privateKey, password) };
}

// Only month/day and family display labels are shared with the children's views.
export async function readBirthdays(keys: Keys, password: string, input: string) {
  const key = await open(keys.locked, password);
  const rows = JSON.parse(privateDecrypt({ key, oaepHash: "sha256" }, Buffer.from(input, "base64")).toString());
  if (!Array.isArray(rows)) throw Error("Invalid birthday list");
  return rows.map(([name, date]) => {
    if (typeof name !== "string" || !name.trim() || name.length > 32 ||
        typeof date !== "string" || !/^\d\d-\d\d$/.test(date) ||
        new Date("2000-" + date + "T00:00:00Z").toISOString().slice(5,10) !== date)
      throw Error("Invalid birthday entry");
    return { name, date };
  });
}
