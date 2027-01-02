import { createHash } from "node:crypto";
import type { State } from "./homework.mts";

// Family dates from the old encrypted list (state/birthdays.enc) as marks of the family channel: one "d<id>" per
// date, the id taken from the name and the day, so moving the same list twice adds nothing new.
export function importDates(state: State, list: { name: string; date: string }[], now = Date.now()): State {
  const out: State = { ...state };
  for (const { name, date } of list) {
    const id = "d" + createHash("sha256").update(name + "|" + date).digest("hex").slice(0, 10);
    if (!out[id]) out[id] = { done: true, time: now, value: `${date}|b|${name}` };
  }
  return out;
}
