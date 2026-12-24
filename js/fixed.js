// fixed.js — tell fixed costs (rent, insurance, electricity, taxes...) apart
// from subscriptions you could cancel.
//
// Both repeat every month, so detect.js finds them all. But a total that is
// mostly rent doesn't help anyone who wants to know what Netflix, the gym and
// the phone add up to. So each one goes into one of two groups:
//  1. If the user moved it by hand, that choice wins.
//  2. If a word in the payment points to a fixed cost, it's fixed.
//  3. If it costs CHF 500 or more a month, it's almost certainly rent or
//     something like it, even when the landlord is just a person's name.
//  4. Everything else is a subscription.

const FIXED_MONTHLY_COST = 500;

// Parts of words: "versicher" also matches "Versicherungen", "Krankenversicherung"
// and names the bank cuts off, like "Muster Versicherun".
const FIXED_WORD_PARTS = [
  "versicher", "assurance", "assicurazion", "insurance", "krankenkasse",
  "elektrizität", "stadtwerk", "wasserwerk", "wasserversorgung", "gemeindewerk", "energie",
  "strassenverkehrsamt", "steueramt", "steuerverwaltung", "hypothek", "liegenschaft",
];

// Whole words only: "CSS" is a health insurer, but "css" inside another word isn't.
const FIXED_WORDS = [
  "miete", "mietzins", "loyer", "affitto", "rent", "prämie", "strom", "steuern", "serafe", "leasing",
  "kita", "krippe", "ekz", "ewz", "ckw", "bkw", "iwb",
  "helsana", "css", "swica", "concordia", "sanitas", "visana", "assura", "kpt", "atupri", "sympany",
  "groupe mutuel", "axa", "mobiliar", "baloise", "helvetia", "generali", "vaudoise", "swiss life",
];

// \p{L} means "any letter", including ä, ö, ü and é.
const FIXED_PATTERN = new RegExp(
  `${FIXED_WORD_PARTS.join("|")}|(?<!\\p{L})(${FIXED_WORDS.join("|")})(?!\\p{L})`,
  "iu"
);

// The groups the user picked by hand: { "netflix": "subscription", "ekz": "fixed" }.
const GROUP_KEY = "abos.group";
const chosenGroups = JSON.parse(localStorage.getItem(GROUP_KEY) || "{}");

// The app's own guess, before looking at what the user picked.
function looksFixed(sub) {
  const latest = sub.payments[sub.payments.length - 1];
  const words = [latest.merchant, latest.text, latest.category].filter(Boolean).join(" ");
  return FIXED_PATTERN.test(words) || sub.monthlyCost >= FIXED_MONTHLY_COST;
}

function isFixed(sub) {
  if (chosenGroups[sub.key]) return chosenGroups[sub.key] === "fixed";
  return looksFixed(sub);
}

// Move a payment to the other group and remember it on this device.
function switchGroup(sub) {
  chosenGroups[sub.key] = isFixed(sub) ? "subscription" : "fixed";
  localStorage.setItem(GROUP_KEY, JSON.stringify(chosenGroups));
}
