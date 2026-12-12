/**
 * One appointment as a calendar file (.ics), for any calendar app.
 *
 * Calendars are shared with partners and colleagues and shown on lock screens,
 * so this says only that there is an appointment. No practitioner, no reason,
 * not our name in the title, and the button address everyone gets.
 */

const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d{3}/g, "");

/** Text as the format wants it, so that a comma or new line can't end a field early. */
const escape = (s: string) => s.replace(/[\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, "\\n");

/** Lines may be no longer than 75 bytes; the rest goes on the next, after a space. */
function fold(line: string): string {
  const out: string[] = [];
  let part = "";
  let size = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (size + n > (out.length ? 74 : 75)) {
      out.push(part);
      part = "";
      size = 0;
    }
    part += ch;
    size += n;
  }
  return [...out, part].join("\r\n ");
}

export function calendarFile(o: { id: string; startsAt: Date; endsAt: Date; changedAt: Date; cancelled: boolean; siteUrl: string }): string {
  const join = `${o.siteUrl}/join`;
  return (
    [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//ThriveSphere//Appointments//EN",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      "BEGIN:VEVENT",
      // The same each time, so downloading it again changes the entry rather than adding another.
      // A client who moves an appointment gets a new booking, so our email asks them to delete the old one.
      `UID:${o.id}@thrivsphere.org`,
      `SEQUENCE:${Math.floor(o.changedAt.getTime() / 1000)}`,
      `DTSTAMP:${stamp(o.changedAt)}`,
      `DTSTART:${stamp(o.startsAt)}`,
      `DTEND:${stamp(o.endsAt)}`,
      "SUMMARY:Appointment",
      `DESCRIPTION:${escape(`Join here and sign in: ${join}`)}`,
      `URL:${join}`,
      "CLASS:PRIVATE",
      `STATUS:${o.cancelled ? "CANCELLED" : "CONFIRMED"}`,
      ...(o.cancelled ? [] : ["BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:Appointment", "TRIGGER:-PT15M", "END:VALARM"]),
      "END:VEVENT",
      "END:VCALENDAR",
    ]
      .map(fold)
      .join("\r\n") + "\r\n"
  );
}
