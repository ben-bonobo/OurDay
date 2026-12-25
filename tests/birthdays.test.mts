import test from "node:test";
import assert from "node:assert/strict";
import { publicEncrypt } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext, Script } from "node:vm";
import { createKeys, readBirthdays } from "../src/birthdays.mts";
import { sealFamily } from "../src/family.mts";
import { open } from "../src/crypto.mts";

test("annual dates roll over separately from school holidays", () => {
  const html = readFileSync("public/index.html", "utf8");
  for (const [, code] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Script(code);
  const ctx: any = { TextEncoder, Date, encodeURIComponent };
  runInNewContext(readFileSync("public/school.js", "utf8"), ctx);
  const holidays = [{start:"2027-01-01",name:"holiday"}];
  const dates = ctx.OurDaySchool.upcomingDates({holidays,birthdays:[{name:"A",date:"12-30"},{name:"B",date:"12-31"},{name:"C",date:"02-29"}]}, "2026-12-31");
  assert.equal(dates.holidays.map((d: any) => d.start).join(), "2027-01-01");
  assert.equal(dates.birthdays.map((d: any) => d.start).join(), "2026-12-31,2027-12-30,2028-02-29");
  assert.equal(holidays.length,1);
});

test("encrypted import reaches both child schedules without the private key",async () => {
  const keys = await createKeys("sample");
  const encrypt = rows => publicEncrypt({key:keys.publicKey,oaepHash:"sha256"},Buffer.from(JSON.stringify(rows))).toString("base64");
  const birthdays = await readBirthdays(keys,"sample",encrypt([["Test","05-06"]]));
  await assert.rejects(readBirthdays(keys,"sample",encrypt([["Test","02-31"]])));
  const kids = ["gil","libby"].map(id=>({id}));
  const bundle = {docs:{"snap/current":{kids,birthdays}},meta:{}};
  const box = await sealFamily(bundle,"sample");
  const parent = await open(box,"sample");
  for(const {id} of kids) {
    const child = await open(box.views[id],parent.meta.invites[id].secret);
    assert.deepEqual(child.docs["snap/current"].birthdays,[{name:"Test",date:"05-06"}]);
    assert.deepEqual(child.meta,{tasks:{[id]:parent.meta.tasks[id]},looks:{[id]:parent.meta.looks[id]}});
  }
});
