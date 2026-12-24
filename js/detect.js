// detect.js — find recurring payments (subscriptions) in a list of transactions.
//
// The idea in plain words:
//  1. Group payments by who was paid ("Netflix", "Swisscom", ...).
//  2. For each group, look at the gaps between payment dates.
//     If the gaps are steady (about 7, 30, 91, 182 or 365 days), it repeats.
//  3. Check that the amounts are similar too. Groceries at Migros repeat
//     often, but the amount changes every time, so they are not a subscription.

const DAY_MS = 24 * 60 * 60 * 1000;

// The rhythms we look for. "days" is the typical gap, "tolerance" how much
// it may differ (months have 28 to 31 days, banks book on weekdays, etc.).
const FREQUENCIES = [
  { id: "weekly", label: "Weekly", days: 7, tolerance: 2, perYear: 52 },
  { id: "monthly", label: "Monthly", days: 30.44, tolerance: 5, perYear: 12 },
  { id: "bimonthly", label: "Every 2 months", days: 60.88, tolerance: 7, perYear: 6 },
  { id: "quarterly", label: "Quarterly", days: 91.3, tolerance: 10, perYear: 4 },
  { id: "halfyearly", label: "Every 6 months", days: 182.6, tolerance: 15, perYear: 2 },
  { id: "yearly", label: "Yearly", days: 365.25, tolerance: 20, perYear: 1 },
];

// Words that say *how* something was paid, not *who* was paid.
// We remove them so "Zahlung Debitkarte Netflix" and "Netflix" end up together.
const NOISE_WORDS = new Set([
  "zahlung", "belastung", "gutschrift", "debitkarte", "kreditkarte", "karte",
  "lsv", "ebill", "e-bill", "twint", "dauerauftrag", "einkauf", "online",
  "kartennummer", "visa", "mastercard", "maestro", "debit", "card", "payment",
  "ag", "gmbh", "sa", "sarl", "ltd", "inc", "com", "www", "ch", "the",
]);

// Some banks put each payment in a category. These categories are never
// subscriptions, so we skip them (it removes things like a lunch that
// happens to cost the same CHF 7.50 every time).
const NOT_SUBSCRIPTION_CATEGORIES = new Set([
  "lebensmittel", "restaurants & bars", "restaurant", "restaurants", "bargeldbezüge", "bargeld",
  "kontoüberträge", "einzahlungen", "groceries", "cash", "cash withdrawals", "transfers",
  "alimentation", "alimentari",
]);

// Some banks write categories as "Main // Sub" (PostFinance); check each part.
function isNotSubscriptionCategory(category) {
  return category
    .toLowerCase()
    .split("//")
    .some((part) => NOT_SUBSCRIPTION_CATEGORIES.has(part.trim()));
}

// Not every export has categories (the UBS PDF doesn't), so we also look at the
// name. Eating out and haircuts can repeat at the same price, but nobody has to
// cancel them. \p{L} means "any letter", so only whole words match.
const NOT_SUBSCRIPTION_NAMES =
  /(?<!\p{L})(cafeteria|caf[eé]|mensa|kantine|restaurant|ristorante|pizzeria|kebab|take ?away|bäckerei|barber|barbershop|coiffeur|coiffure|hairdresser)(?!\p{L})/iu;

// Turn a payee text into a short grouping key, e.g.
// "NETFLIX.COM; Los Gatos 866-579-7172" -> "netflix".
function merchantKey(merchant) {
  let s = (merchant || "").toLowerCase();
  s = s.split(";")[0]; // UBS puts the city after a semicolon
  s = s.replace(/[0-9]+/g, " "); // card numbers, dates, reference numbers
  s = s.replace(/[^a-zäöüéèàç]+/g, " "); // punctuation becomes a space
  const words = s.split(" ").filter((w) => w.length > 1 && !NOISE_WORDS.has(w));
  // Usually the first word is the brand: "Sunrise GmbH" and "Sunrise LLC yallo"
  // are the same phone bill. But payment services like PayPal sit in front of
  // the real shop, so for those we keep the second word too.
  const WRAPPERS = ["paypal", "sumup", "zettle", "stripe", "klarna"];
  return WRAPPERS.includes(words[0]) ? words.slice(0, 2).join(" ") : words.slice(0, 1).join(" ");
}

// Make a readable name: "NETFLIX.COM; Los Gatos" -> "Netflix.com".
function displayName(merchant) {
  let s = (merchant || "").split(";")[0].replace(/\s+\d[\d\s\-/]*$/, "").trim();
  // e-banking payments often add the address: "SUNRISE GMBH CH GLATTPARK 8152".
  s = s.split(/\s+CH\s+/)[0];
  if (s === s.toUpperCase()) {
    // ALL CAPS looks shouty; turn "NETFLIX.COM" into "Netflix.com".
    s = s.toLowerCase().replace(/(^|[\s(])[^\s(]/g, (c) => c.toUpperCase());
    // Company endings look wrong in title case: "Ag" -> "AG", "Gmbh" -> "GmbH".
    s = s.replace(/\b(Ag|Sa|Ab|Gmbh)\b/g, (w) => ({ Ag: "AG", Sa: "SA", Ab: "AB", Gmbh: "GmbH" })[w]);
  }
  // Payment services put the real shop after a "*": "PAYPAL *SPOTIFY*P4A3"
  // becomes "Spotify (via PayPal)".
  const via = s.match(/^(paypal|sumup|google|zettle)\s*\*\s*([^*]+)/i);
  if (via) {
    const shop = via[2].trim().toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
    const service = { paypal: "PayPal", sumup: "SumUp", google: "Google", zettle: "Zettle" };
    s = shop + " (via " + service[via[1].toLowerCase()] + ")";
  }
  return s || "Unknown";
}

// The middle value of a list of numbers (less sensitive to outliers than an average).
function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// Distance between two days of the month, going round the month
// (the 30th and the 2nd are 2 days apart, not 28).
function dayDistance(a, b) {
  const diff = Math.abs(a - b);
  return Math.min(diff, 30 - diff);
}

// Month number counting from year 0, so months can be subtracted.
function monthIndex(date) {
  return date.getFullYear() * 12 + date.getMonth();
}

// Test 1: are the gaps between payments steady?
// Returns the matching frequency, or null.
function steadyGapFrequency(payments) {
  const gaps = [];
  for (let i = 1; i < payments.length; i++) {
    gaps.push(Math.round((payments[i].date - payments[i - 1].date) / DAY_MS));
  }
  const typicalGap = median(gaps);
  const frequency = FREQUENCIES.find((f) => Math.abs(typicalGap - f.days) <= f.tolerance);
  if (!frequency) return null;

  // Weekly and monthly need at least 3 payments to be believable.
  // Yearly can only show up twice in 13 months, so 2 is fine there.
  if (payments.length < 3 && frequency.days < 80) return null;

  // At least two thirds of the gaps must fit the rhythm.
  const steady = gaps.filter((g) => Math.abs(g - frequency.days) <= frequency.tolerance);
  if (steady.length / gaps.length < 2 / 3) return null;
  return frequency;
}

// Test 2: "about once a month, around the same day".
// Real bills are messier than test 1 expects: a phone bill might come on the
// 3rd one month and the 30th the next, or an extra charge shows up in between.
function looksMonthly(payments, checkDay) {
  const first = monthIndex(payments[0].date);
  const last = monthIndex(payments[payments.length - 1].date);
  const monthsSpanned = last - first + 1;
  if (monthsSpanned < 3) return false;

  // A payment in (almost) every month...
  const monthsWithPayment = new Set(payments.map((p) => monthIndex(p.date))).size;
  if (monthsWithPayment / monthsSpanned < 0.8) return false;
  // ...but not many per month (that would be shopping, not a bill).
  if (payments.length / monthsWithPayment > 1.5) return false;

  // Mostly around the same day of the month. Only checked when we split a
  // merchant by price (see step 3), where random matches are more likely.
  if (!checkDay) return true;
  const days = payments.map((p) => p.date.getDate());
  const typicalDay = median(days);
  return median(days.map((d) => dayDistance(d, typicalDay))) <= 6;
}

// Check one group of payments. Returns a subscription object, or null.
function checkGroup(key, payments, lastDateInFile, strict) {
  if (payments.length < 2) return null;
  payments.sort((a, b) => a.date - b.date);

  // Amounts must be similar: two thirds within 25% of the typical amount.
  // This still allows a price increase, e.g. Spotify going from 12.95 to 13.95.
  const amounts = payments.map((p) => Math.abs(p.amount));
  const typicalAmount = median(amounts);
  const isTypical = (p) => Math.abs(Math.abs(p.amount) - typicalAmount) / typicalAmount <= 0.25;
  if (payments.filter(isTypical).length / payments.length < 2 / 3) return null;

  let frequency = steadyGapFrequency(payments);
  if (!frequency && looksMonthly(payments, strict)) {
    frequency = FREQUENCIES.find((f) => f.id === "monthly");
  }
  if (!frequency) return null;

  // Use the newest *typical* payment for the current price, so a one-off
  // extra charge (e.g. an App Store purchase) doesn't count as the price.
  // But if the last two payments match each other, that *is* the price now
  // (e.g. someone upgraded Spotify from 8.95 to 15.95 two months ago).
  const typical = payments.filter(isTypical);
  const firstTypical = typical[0];
  const n = payments.length;
  const lastTwoMatch = n >= 2 && payments[n - 1].amount === payments[n - 2].amount;
  const latest = lastTwoMatch ? payments[n - 1] : typical[typical.length - 1];
  const currentAmount = Math.abs(latest.amount);
  const firstAmount = Math.abs(firstTypical.amount);

  // When do we expect the next payment?
  const nextDate = new Date(latest.date.getTime() + frequency.days * DAY_MS);

  // If the next payment is long overdue at the end of the file, it was
  // probably cancelled. We still show it, but leave it out of the total.
  const daysOverdue = (lastDateInFile - nextDate) / DAY_MS;
  const probablyEnded = daysOverdue > frequency.tolerance + 7;

  return {
    key,
    name: displayName(latest.merchant),
    frequency,
    count: payments.length,
    amount: currentAmount,
    currency: latest.currency,
    monthlyCost: (currentAmount * frequency.perYear) / 12,
    firstDate: payments[0].date,
    lastDate: payments[payments.length - 1].date,
    nextDate,
    // Price changed since the first payment (more than 2%)?
    priceChange:
      Math.abs(currentAmount - firstAmount) / firstAmount > 0.02 ? currentAmount - firstAmount : 0,
    // Only 2 payments is a weaker signal than 6.
    confidence: payments.length >= 3 ? "high" : "low",
    probablyEnded,
    payments,
  };
}

// Main function. Takes transactions and returns a list of subscriptions,
// most expensive per month first.
function detectSubscriptions(transactions) {
  if (transactions.length === 0) return [];

  // The newest date in the file: used to tell whether a subscription is still running.
  const lastDateInFile = new Date(Math.max(...transactions.map((t) => t.date.getTime())));

  // Step 1: group outgoing payments by merchant key.
  const groups = new Map();
  for (const t of transactions) {
    if (t.amount >= 0) continue; // ignore money coming in
    if (t.category && isNotSubscriptionCategory(t.category)) continue;
    if (NOT_SUBSCRIPTION_NAMES.test(t.merchant || "")) continue;
    const key = merchantKey(t.merchant);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }

  const results = [];

  for (const [key, payments] of groups) {
    // Step 2: does the whole group repeat?
    const whole = checkGroup(key, payments, lastDateInFile, false);
    if (whole) {
      results.push(whole);
      continue;
    }
    // Step 3: if not, one merchant may hide several subscriptions with
    // different prices (Apple, Google, PayPal...). Try each exact amount alone.
    const byAmount = new Map();
    for (const p of payments) {
      const cents = Math.round(Math.abs(p.amount) * 100);
      if (!byAmount.has(cents)) byAmount.set(cents, []);
      byAmount.get(cents).push(p);
    }
    for (const [cents, samePrice] of byAmount) {
      const sub = checkGroup(key + "|" + cents, samePrice, lastDateInFile, true);
      if (sub) results.push(sub);
    }
  }

  // A pattern that only showed up twice and has already stopped is mostly
  // noise (two shopping trips a month apart), so leave those out.
  const shown = results.filter((r) => !(r.probablyEnded && r.count < 3));
  shown.sort((a, b) => b.monthlyCost - a.monthlyCost);
  return shown;
}
