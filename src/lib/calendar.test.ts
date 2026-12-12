import { it } from "node:test";
import assert from "node:assert/strict";
import { calendarFile } from "./calendar";

const one = { id: "0b1c2d3e-0000-4000-8000-000000000000", startsAt: new Date("2026-12-14T14:00:00Z"), endsAt: new Date("2026-12-14T14:50:00Z"), changedAt: new Date("2026-12-12T09:00:00Z"), cancelled: false, siteUrl: "https://thrivsphere.org" };

it("makes a calendar entry that gives nothing away", () => {
  const file = calendarFile(one);
  assert.match(file, /DTSTART:20261214T140000Z\r\nDTEND:20261214T145000Z\r\nSUMMARY:Appointment\r\n/);
  assert.match(file, /URL:https:\/\/thrivsphere\.org\/join\r\n/);
  assert.ok(!/\/meet\/|consultation|wellbeing|with /i.test(file));
  assert.ok(file.split("\r\n").every((l) => Buffer.byteLength(l) <= 75));
  assert.ok(!/[^\r]\n/.test(file));
});

it("keeps the same identity when it changes, and says when it's off", () => {
  const later = calendarFile({ ...one, changedAt: new Date("2026-12-13T09:00:00Z"), cancelled: true });
  const id = (f: string) => /UID:(.*)\r/.exec(f)![1];
  const turn = (f: string) => Number(/SEQUENCE:(\d+)/.exec(f)![1]);
  assert.equal(id(later), id(calendarFile(one)));
  assert.ok(turn(later) > turn(calendarFile(one)) && turn(later) < 2 ** 31);
  assert.match(later, /STATUS:CANCELLED/);
  assert.ok(!later.includes("VALARM"));
});
