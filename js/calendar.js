// calendar.js — turn subscriptions into a calendar file (.ics).
//
// .ics is the standard format every calendar app understands (Apple Calendar,
// Google Calendar, Outlook). Each subscription becomes a repeating all-day
// event on its next expected payment date, with a reminder two days before.

// How each rhythm is written in the calendar format ("RRULE").
const RRULES = {
  weekly: "FREQ=WEEKLY",
  monthly: "FREQ=MONTHLY",
  bimonthly: "FREQ=MONTHLY;INTERVAL=2",
  quarterly: "FREQ=MONTHLY;INTERVAL=3",
  halfyearly: "FREQ=MONTHLY;INTERVAL=6",
  yearly: "FREQ=YEARLY",
};

// Date -> "20261215", the date format .ics files use.
function icsDate(date) {
  return dateToText(date).replace(/-/g, "");
}

// Commas, semicolons and backslashes have a special meaning in .ics text.
function icsText(s) {
  return String(s).replace(/\\/g, "\\\\").replace(/([,;])/g, "\\$1").replace(/\n/g, "\\n");
}

// Build the whole calendar file as text.
function buildCalendar(subs) {
  const now = new Date();
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Abos//Subscription reminders//EN",
    "CALSCALE:GREGORIAN",
  ];

  for (const s of subs) {
    // If the expected date is already in the past, move it forward by one rhythm
    // at a time until it's in the future.
    let next = new Date(s.nextDate);
    while (next < now) next = new Date(next.getTime() + s.frequency.days * DAY_MS);
    const dayAfter = new Date(next.getTime() + DAY_MS);

    const money = formatMoney(s.amount, s.currency);
    const note =
      s.frequency.id === "yearly"
        ? `Renews yearly at ${money}. If you want to cancel, check the notice period now.`
        : `${s.frequency.label} payment of about ${money}, found by Abos.`;

    lines.push(
      "BEGIN:VEVENT",
      // A stable id, so importing again updates the event instead of doubling it.
      `UID:abos-${s.key.replace(/[^a-z0-9]/gi, "-")}@abos`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${icsDate(next)}`,
      `DTEND;VALUE=DATE:${icsDate(dayAfter)}`,
      `RRULE:${RRULES[s.frequency.id]}`,
      `SUMMARY:${icsText(s.name + " · " + money)}`,
      `DESCRIPTION:${icsText(note)}`,
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `DESCRIPTION:${icsText(s.name + " is due in 2 days")}`,
      "TRIGGER:-P2D",
      "END:VALARM",
      "END:VEVENT"
    );
  }
  lines.push("END:VCALENDAR");
  // The .ics standard wants Windows line endings.
  return lines.join("\r\n") + "\r\n";
}

// Make the browser download the file.
function downloadCalendar(subs) {
  const blob = new Blob([buildCalendar(subs)], { type: "text/calendar" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "abos-reminders.ics";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
