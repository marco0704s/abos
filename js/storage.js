// storage.js — remember transactions on this device, if the user agrees.
//
// We use localStorage: a small storage space every browser gives each website.
// It stays on this computer or phone only; nothing is sent anywhere.
// Dates can't be stored directly, so we save them as text ("2026-12-15")
// and turn them back into Date objects when loading.

const STORE_KEY = "abos.transactions";
const CONSENT_KEY = "abos.remember"; // "yes", "no", or missing (not asked yet)

// Date -> "2026-12-15" (in local time, so the day doesn't shift).
function dateToText(date) {
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${m}-${d}`;
}

function getConsent() {
  try {
    return localStorage.getItem(CONSENT_KEY);
  } catch (e) {
    return "no"; // storage blocked (e.g. private mode): behave as "don't remember"
  }
}

function setConsent(value) {
  try {
    localStorage.setItem(CONSENT_KEY, value);
  } catch (e) {
    /* nothing we can do */
  }
}

// Load saved transactions. Returns [] if there are none.
function loadSavedTransactions() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || "[]");
    return raw.map((t) => ({ ...t, date: parseDate(t.date) }));
  } catch (e) {
    return [];
  }
}

// Save transactions. Returns false if the browser refused (e.g. storage full).
function saveTransactions(transactions) {
  const plain = transactions.map((t) => ({ ...t, date: dateToText(t.date) }));
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(plain));
    return true;
  } catch (e) {
    return false;
  }
}

// Delete everything the app saved: transactions, consent and unticked payees.
function forgetEverything() {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("abos.")) localStorage.removeItem(key);
    }
  } catch (e) {
    /* nothing to delete */
  }
}

// Put two lists of transactions together and drop exact duplicates,
// e.g. when the same month was loaded twice.
function mergeTransactions(a, b) {
  const seen = new Set();
  const result = [];
  for (const t of [...a, ...b]) {
    const id = t.date.getTime() + "|" + t.amount + "|" + t.text;
    if (seen.has(id)) continue;
    seen.add(id);
    result.push(t);
  }
  return result;
}

// Compare two detection results (before and after new data) and describe
// what changed, in plain sentences the page can show.
function describeChanges(before, after) {
  const old = new Map(before.map((s) => [s.key, s]));
  const changes = [];
  for (const s of after) {
    const was = old.get(s.key);
    if (!was) {
      if (!s.probablyEnded) changes.push({ kind: "new", sub: s });
    } else if (s.probablyEnded && !was.probablyEnded) {
      changes.push({ kind: "ended", sub: s });
    } else if (Math.abs(s.amount - was.amount) >= 0.05) {
      changes.push({ kind: "price", sub: s, diff: s.amount - was.amount });
    }
  }
  return changes;
}
