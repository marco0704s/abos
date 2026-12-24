// app.js — connects the page to the CSV reader and the detector.
// It reads the file, runs the detection, and draws the results.

// ---- Small helpers ---------------------------------------------------------

// Shortcut for document.querySelector.
const $ = (selector) => document.querySelector(selector);

// Format money the Swiss way: "CHF 1’234.50".
function formatMoney(amount, currency = "CHF") {
  return new Intl.NumberFormat("de-CH", { style: "currency", currency }).format(amount);
}

// Format a date as "19.12.2026".
function formatDate(date) {
  return date.toLocaleDateString("de-CH");
}

// Create an element with a class and text in one line.
// Using textContent (not innerHTML) means text from the bank file can never
// be run as code on the page.
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// ---- State -----------------------------------------------------------------
// Data lives in memory while the page is open. Small choices are kept in the
// browser so they're remembered next time: the payees the user unticked, the
// ones marked "could cancel", and which bank was picked. Transactions are only
// saved if the user says yes (see storage.js).

let subscriptions = [];
const EXCLUDED_KEY = "abos.excluded";
const excluded = new Set(JSON.parse(localStorage.getItem(EXCLUDED_KEY) || "[]"));

function saveExcluded() {
  localStorage.setItem(EXCLUDED_KEY, JSON.stringify([...excluded]));
}

// "What if I cancel?": payees the user marked as ones they could live without.
const CANCEL_KEY = "abos.cancel";
const toCancel = new Set(JSON.parse(localStorage.getItem(CANCEL_KEY) || "[]"));
function saveToCancel() {
  localStorage.setItem(CANCEL_KEY, JSON.stringify([...toCancel]));
}

// Is this subscription counted in the total?
function isCounted(sub) {
  if (excluded.has(sub.key)) return false;
  if (excluded.has("+" + sub.key)) return true; // user ticked an ended one back on
  return !sub.probablyEnded;
}

// ---- Loading files ---------------------------------------------------------

// Every transaction loaded so far. When the user agreed to "remember",
// this starts with what was saved last time.
let allTransactions = [];

async function handleFiles(files, isSample = false) {
  const status = $("#status");
  status.textContent = "";
  status.className = "status";

  let fresh = [];
  let banks = new Set();
  try {
    for (const file of files) {
      // PDFs go to the PDF reader, everything else is treated as CSV.
      const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
      if (isPdf) status.textContent = "Reading the PDF…";
      const { bank, transactions } = isPdf ? await readBankPdf(file) : readBankCsv(await readFileAsText(file));
      banks.add(bank);
      fresh = fresh.concat(transactions);
    }
  } catch (err) {
    status.textContent = err.message;
    status.className = "status error";
    return;
  }

  if (fresh.length === 0) {
    status.textContent = "The file was read, but no transactions were found in it.";
    status.className = "status error";
    return;
  }

  // The sample is shown on its own: never mixed with or saved over real data.
  const base = isSample ? [] : allTransactions;
  const before = base.length ? detectSubscriptions(base) : [];
  const merged = mergeTransactions(base, fresh);
  const added = merged.length - base.length;

  if (!isSample) {
    allTransactions = merged;
    if (getConsent() === "yes") saveTransactions(allTransactions);
  }

  const fileWord = files.length === 1 ? "1 file" : `${files.length} files`;
  status.textContent =
    `${[...banks].join(", ")}: read ${fresh.length} transactions from ${fileWord}` +
    (base.length ? `, ${added} of them new.` : ".");

  subscriptions = detectSubscriptions(merged);
  render(merged);

  // What changed since last time? Only makes sense if there was a "last time".
  renderChanges(base.length ? describeChanges(before, subscriptions) : null);

  // Ask once whether to remember the data on this device.
  $("#remember").hidden = isSample || getConsent() !== null;
}

// Show what's already saved on this device, if anything.
function showSaved() {
  if (getConsent() !== "yes") return;
  allTransactions = loadSavedTransactions();
  if (allTransactions.length === 0) return;
  subscriptions = detectSubscriptions(allTransactions);
  render(allTransactions);
  $("#status").textContent = "Showing your saved payments. Add your newest export to update.";
}

// ---- Drawing the results ---------------------------------------------------

// The transactions currently on screen (real or sample), for redrawing.
let lastShown = [];

function render(transactions) {
  lastShown = transactions;
  $("#results").hidden = false;

  // The big drop box isn't needed any more: swap it for a small button.
  $("#bank-step").hidden = true;
  $("#drop").hidden = true;
  $("#sample").parentElement.hidden = true;
  $("#again").hidden = false;
  $("#forget").hidden = getConsent() !== "yes";

  // Which period do we have? Short periods can't show yearly payments.
  const from = new Date(Math.min(...transactions.map((t) => t.date)));
  const to = new Date(Math.max(...transactions.map((t) => t.date)));
  let period = `Covers ${formatDate(from)} to ${formatDate(to)}.`;
  if ((to - from) / (30.44 * DAY_MS) < 13) {
    period += " Add older exports until you cover 13 months, so yearly payments show up too.";
  }
  $("#period").textContent = period;

  // Two lists: subscriptions first, fixed costs (rent, insurance...) below.
  const fixed = subscriptions.filter(isFixed);
  const cancellable = subscriptions.filter((s) => !isFixed(s));
  $("#list").replaceChildren(...cancellable.map(renderRow));
  $("#fixed-list").replaceChildren(...fixed.map(renderRow));
  $("#fixed").hidden = fixed.length === 0;

  if (cancellable.length === 0) {
    const what = fixed.length ? "No subscriptions found, only fixed costs." : "No recurring payments found in this file.";
    $("#list").append(el("p", "empty", what));
  }
  renderTotals();
}

// How many payments an opened row shows before "Show all".
const PAYMENTS_SHOWN = 4;

function renderRow(sub) {
  const row = el("details", "sub" + (isCounted(sub) ? "" : " off"));
  row.dataset.key = sub.key;
  const summary = el("summary");

  // Checkbox: include this one in the total or not.
  const check = el("input");
  check.type = "checkbox";
  check.checked = isCounted(sub);
  check.title = "Count in total";
  check.addEventListener("click", (e) => e.stopPropagation()); // don't open the row
  check.addEventListener("change", () => {
    excluded.delete(sub.key);
    excluded.delete("+" + sub.key);
    if (check.checked && sub.probablyEnded) excluded.add("+" + sub.key);
    if (!check.checked && !sub.probablyEnded) excluded.add(sub.key);
    saveExcluded();
    row.classList.toggle("off", !check.checked);
    renderTotals();
  });

  const name = el("span", "name", sub.name);
  const tags = el("span", "tags");
  tags.append(el("span", "tag", sub.frequency.label));
  if (sub.probablyEnded) tags.append(el("span", "tag warn", "Probably ended"));
  if (sub.confidence === "low") tags.append(el("span", "tag", "Only 2 payments"));
  if (sub.priceChange > 0) {
    tags.append(el("span", "tag warn", "Price up " + formatMoney(sub.priceChange, sub.currency)));
  }

  const amount = el("span", "amount", formatMoney(sub.amount, sub.currency));
  const monthly = el("span", "monthly", formatMoney(sub.monthlyCost, sub.currency));
  monthly.append(el("span", "unit", " /mo"));

  // "Could cancel" toggle for the "What if I cancel?" savings line.
  // Fixed costs don't get one: nobody cancels their rent to save money.
  const cancel = el("button", "cancel", toCancel.has(sub.key) ? "✓ Could cancel" : "Could cancel?");
  cancel.type = "button";
  cancel.setAttribute("aria-pressed", toCancel.has(sub.key));
  row.classList.toggle("cancelling", !isFixed(sub) && toCancel.has(sub.key));
  cancel.addEventListener("click", (e) => {
    e.preventDefault(); // a button inside <summary> would otherwise open the row
    if (toCancel.has(sub.key)) toCancel.delete(sub.key);
    else toCancel.add(sub.key);
    saveToCancel();
    const on = toCancel.has(sub.key);
    cancel.textContent = on ? "✓ Could cancel" : "Could cancel?";
    cancel.setAttribute("aria-pressed", on);
    row.classList.toggle("cancelling", on);
    renderTotals();
  });
  if (!isFixed(sub)) tags.append(cancel);

  summary.append(check, name, tags, amount, monthly);
  row.append(summary);

  // Hidden part: details, the newest payments and a way to switch group.
  const info = el("div", "info");
  info.append(
    el(
      "p",
      null,
      sub.probablyEnded
        ? `Last paid ${formatDate(sub.lastDate)}. The next payment was due around ${formatDate(sub.nextDate)} but didn't show up.`
        : `Last paid ${formatDate(sub.lastDate)}. Next one expected around ${formatDate(sub.nextDate)}.`
    )
  );
  const newestFirst = [...sub.payments].reverse();
  // The bank's own text, once. It's nearly the same for every payment.
  info.append(el("p", "bank-text", `On your statement: ${newestFirst[0].text}`));

  const table = el("table");
  const addPayments = (payments) => {
    for (const p of payments) {
      const tr = el("tr");
      tr.append(el("td", null, formatDate(p.date)), el("td", "num", formatMoney(Math.abs(p.amount), p.currency)));
      table.append(tr);
    }
  };
  addPayments(newestFirst.slice(0, PAYMENTS_SHOWN));
  info.append(table);

  const buttons = el("div", "info-buttons");
  if (newestFirst.length > PAYMENTS_SHOWN) {
    const more = el("button", "link", `Show all ${newestFirst.length} payments`);
    more.type = "button";
    more.addEventListener("click", () => {
      addPayments(newestFirst.slice(PAYMENTS_SHOWN));
      more.remove();
    });
    buttons.append(more);
  }

  // For when the app guessed the group wrong.
  const move = el("button", "link", isFixed(sub) ? "Move to subscriptions" : "Move to fixed costs");
  move.type = "button";
  move.addEventListener("click", () => {
    switchGroup(sub);
    render(lastShown);
    // Follow the row to its new place.
    const moved = [...document.querySelectorAll(".sub")].find((r) => r.dataset.key === sub.key);
    moved.scrollIntoView({ block: "center" });
    moved.querySelector("summary").focus({ preventScroll: true });
  });
  buttons.append(move);

  info.append(buttons);
  row.append(info);
  return row;
}

// The "What changed" card. changes is null when there's nothing to compare.
function renderChanges(changes) {
  const box = $("#changes");
  const list = $("#changes ul");
  list.replaceChildren();
  if (!changes) {
    box.hidden = true;
    return;
  }
  if (changes.length === 0) {
    list.append(el("li", null, "Nothing new. Same subscriptions, same prices."));
  }
  for (const c of changes) {
    const money = formatMoney(c.sub.amount, c.sub.currency);
    let text;
    if (c.kind === "new") text = `New: ${c.sub.name}, ${money} ${c.sub.frequency.label.toLowerCase()}`;
    if (c.kind === "ended") text = `${c.sub.name} wasn't charged when expected. Cancelled?`;
    if (c.kind === "price") {
      const word = c.diff > 0 ? "up" : "down";
      text = `${c.sub.name} went ${word} ${formatMoney(Math.abs(c.diff), c.sub.currency)} to ${money}`;
    }
    list.append(el("li", c.kind === "new" || (c.kind === "price" && c.diff > 0) ? "warn" : null, text));
  }
  box.hidden = false;
}

function renderTotals() {
  // The big number is only what could be cancelled. Fixed costs get their own total.
  const counted = subscriptions.filter((s) => isCounted(s) && !isFixed(s));
  const fixed = subscriptions.filter((s) => isCounted(s) && isFixed(s));
  // Note: this adds amounts as CHF. Foreign-currency accounts are rare in a
  // single export; mixing currencies is a later improvement.
  const monthly = counted.reduce((sum, s) => sum + s.monthlyCost, 0);
  $("#total-month").textContent = formatMoney(monthly);
  $("#total-year").textContent = formatMoney(monthly * 12);
  $("#total-count").textContent = String(counted.length);
  const fixedMonthly = fixed.reduce((sum, s) => sum + s.monthlyCost, 0);
  $("#total-fixed").textContent = formatMoney(fixedMonthly);

  // What would cancelling the marked ones save?
  const marked = counted.filter((s) => toCancel.has(s.key));
  const saving = marked.reduce((sum, s) => sum + s.monthlyCost, 0);
  $("#savings").hidden = marked.length === 0;
  if (marked.length) {
    const what = marked.length === 1 ? marked[0].name : `these ${marked.length}`;
    $("#savings-text").textContent =
      `Cancel ${what} and you'd save ${formatMoney(saving)} a month, ` +
      `${formatMoney(saving * 12)} a year. Your subscriptions would then cost ${formatMoney(monthly - saving)} a month.`;
  }
}

// ---- Step 1: which bank? ---------------------------------------------------
// What each bank's export looks like and where to find it. "checked" means
// tested with a real export; the others are built from published examples.
const BANKS = [
  { id: "ubs", name: "UBS", files: "CSV or PDF", checked: true,
    how: "In UBS e-banking, open the account, go to the list of transactions and use Export. CSV works best; the PDF statement works too." },
  { id: "postfinance", name: "PostFinance", files: "CSV",
    how: "In PostFinance e-finance, open the account's transactions and export them as CSV." },
  { id: "zkb", name: "ZKB", files: "CSV",
    how: "In ZKB eBanking, open the account's bookings and export them as CSV." },
  { id: "raiffeisen", name: "Raiffeisen", files: "CSV",
    how: "In Raiffeisen e-banking, open the account's bookings and export them as CSV." },
  { id: "revolut", name: "Revolut", files: "CSV",
    how: "In the Revolut app, open your account, choose Statement and pick the Excel/CSV format." },
  { id: "neon", name: "Neon", files: "CSV",
    how: "In the Neon app, open your account statement and export it as CSV." },
  { id: "other", name: "Another bank", files: "CSV",
    how: "Abos tries any CSV that has a date, a description and an amount column. If it can't read your file, it will say so." },
];
const BANK_KEY = "abos.bank";

function chooseBank(id) {
  const bank = BANKS.find((b) => b.id === id);
  if (!bank) return;
  localStorage.setItem(BANK_KEY, id);
  document.querySelectorAll("#banks button").forEach((b) => b.setAttribute("aria-checked", b.dataset.id === id));

  let tip = bank.how + " Export 13 months or more, so yearly payments show up too.";
  if (!bank.checked && id !== "other") tip += ` (${bank.name} support is new and hasn't been tested with a real export yet.)`;
  $("#bank-tip").textContent = tip;
  $("#bank-tip").hidden = false;

  $("#drop-title").textContent = `2 · Drop your ${id === "other" ? "" : bank.name + " "}export here`;
  $("#drop-note").textContent = `${bank.files}. One file or many at once.`;
  $("#drop").hidden = false;
  $("#sample").parentElement.hidden = false; // the sample link also waits for the bank choice
}

// Draw one button per bank.
for (const bank of BANKS) {
  const b = el("button", "bank", bank.name);
  b.type = "button";
  b.dataset.id = bank.id;
  b.setAttribute("role", "radio");
  b.setAttribute("aria-checked", "false");
  b.addEventListener("click", () => chooseBank(bank.id));
  $("#banks").append(b);
}
// Returning visitors: pick the bank they chose last time.
chooseBank(localStorage.getItem(BANK_KEY));

// ---- Wiring up the page ----------------------------------------------------

const drop = $("#drop");
const input = $("#file");

input.addEventListener("change", () => handleFiles([...input.files]));

// Drag and drop: highlight the box while a file is over it.
drop.addEventListener("dragover", (e) => {
  e.preventDefault();
  drop.classList.add("over");
});
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => {
  e.preventDefault();
  drop.classList.remove("over");
  handleFiles([...e.dataTransfer.files]);
});

// "Try it with sample data" loads a made-up UBS export that ships with the app.
async function loadSample() {
  const res = await fetch("sample/ubs-sample.csv");
  const blob = await res.blob();
  handleFiles([new File([blob], "ubs-sample.csv")], true);
}
$("#sample").addEventListener("click", loadSample);

// "Load other files" opens the same file picker as the drop box.
$("#again").addEventListener("click", () => input.click());

// The "remember on this device?" question.
$("#remember-yes").addEventListener("click", () => {
  setConsent("yes");
  saveTransactions(allTransactions);
  $("#remember").hidden = true;
  $("#forget").hidden = false;
});
$("#remember-no").addEventListener("click", () => {
  setConsent("no");
  $("#remember").hidden = true;
});

// Clear all "could cancel" marks.
$("#savings-clear").addEventListener("click", () => {
  toCancel.clear();
  saveToCancel();
  render(lastShown);
});

// Delete everything saved and start over.
$("#forget").addEventListener("click", () => {
  forgetEverything();
  location.reload();
});

// Calendar reminders for everything that's counted in the total.
$("#calendar").addEventListener("click", () => {
  downloadCalendar(subscriptions.filter(isCounted));
});

// A link ending in "#demo" opens the app with the sample already loaded,
// handy for showing it to someone (e.g. from the portfolio site).
if (location.hash === "#demo") loadSample();
else showSaved();

// Register the service worker so the app works offline and can be installed.
// (Service workers only run over https or on localhost, not from file://.)
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  // .catch: some places (like previews inside other sites) don't allow it; the app still works.
  // updateViaCache "none": always check sw.js itself on the server, not in the browser's cache.
  navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).catch(() => {});

  // When a new version of the service worker takes over (e.g. right after an
  // update), reload once so the page shows the new files instead of old ones.
  // Not on the very first visit, when there was no service worker before.
  if (navigator.serviceWorker.controller) {
    let reloaded = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      // Don't throw away results someone is looking at; they get the update next visit.
      if (reloaded || !$("#results").hidden) return;
      reloaded = true;
      location.reload();
    });
  }
}
