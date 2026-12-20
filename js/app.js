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
// All data lives only in memory while the page is open. The only thing saved
// in the browser is the list of payees the user unticked, so that choice is
// remembered next time. No amounts or transactions are stored.

let subscriptions = [];
const EXCLUDED_KEY = "abos.excluded";
const excluded = new Set(JSON.parse(localStorage.getItem(EXCLUDED_KEY) || "[]"));

function saveExcluded() {
  localStorage.setItem(EXCLUDED_KEY, JSON.stringify([...excluded]));
}

// Is this subscription counted in the total?
function isCounted(sub) {
  if (excluded.has(sub.key)) return false;
  if (excluded.has("+" + sub.key)) return true; // user ticked an ended one back on
  return !sub.probablyEnded;
}

// ---- Loading files ---------------------------------------------------------

async function handleFiles(files) {
  const status = $("#status");
  status.textContent = "";
  status.className = "status";

  let all = [];
  let banks = new Set();
  try {
    for (const file of files) {
      const text = await readFileAsText(file);
      const { bank, transactions } = readBankCsv(text);
      banks.add(bank);
      all = all.concat(transactions);
    }
  } catch (err) {
    status.textContent = err.message;
    status.className = "status error";
    return;
  }

  // If the same period was exported twice, drop exact duplicates.
  const seen = new Set();
  all = all.filter((t) => {
    const id = t.date.getTime() + "|" + t.amount + "|" + t.text;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });

  if (all.length === 0) {
    status.textContent = "The file was read, but no transactions were found in it.";
    status.className = "status error";
    return;
  }

  const from = new Date(Math.min(...all.map((t) => t.date)));
  const to = new Date(Math.max(...all.map((t) => t.date)));
  const fileWord = files.length === 1 ? "1 file" : `${files.length} files`;
  status.textContent =
    `${[...banks].join(", ")}: read ${all.length} transactions from ${fileWord}, ` +
    `${formatDate(from)} to ${formatDate(to)}.`;

  // Short exports can't show yearly payments; say so.
  const months = (to - from) / (30.44 * DAY_MS);
  if (months < 13) {
    status.textContent += ` Tip: add files until you cover 13 months, so yearly payments show up too.`;
  }

  subscriptions = detectSubscriptions(all);
  render();

  // The big drop box isn't needed any more: swap it for a small button.
  $("#drop").hidden = true;
  $("#sample").parentElement.hidden = true;
  $("#again").hidden = false;
}

// ---- Drawing the results ---------------------------------------------------

function render() {
  const list = $("#list");
  list.replaceChildren();
  $("#results").hidden = false;

  if (subscriptions.length === 0) {
    list.append(el("p", "empty", "No recurring payments found in this file."));
  }

  for (const sub of subscriptions) {
    list.append(renderRow(sub));
  }
  renderTotals();
}

function renderRow(sub) {
  const row = el("details", "sub" + (isCounted(sub) ? "" : " off"));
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

  // A round badge with the first letter, coloured by the name,
  // like the logos in a banking app.
  const avatar = el("span", "avatar", sub.name.charAt(0).toUpperCase());
  let hash = 0;
  for (const ch of sub.name) hash = (hash * 31 + ch.charCodeAt(0)) % 360;
  avatar.style.setProperty("--hue", hash);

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

  summary.append(check, avatar, name, tags, amount, monthly);
  row.append(summary);

  // Hidden part: details and every payment found.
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
  const table = el("table");
  for (const p of [...sub.payments].reverse()) {
    const tr = el("tr");
    tr.append(el("td", null, formatDate(p.date)), el("td", null, p.text), el("td", "num", formatMoney(p.amount, p.currency)));
    table.append(tr);
  }
  info.append(table);
  row.append(info);
  return row;
}

function renderTotals() {
  const counted = subscriptions.filter(isCounted);
  // Note: this adds amounts as CHF. Foreign-currency accounts are rare in a
  // single export; mixing currencies is a later improvement.
  const monthly = counted.reduce((sum, s) => sum + s.monthlyCost, 0);
  $("#total-month").textContent = formatMoney(monthly);
  $("#total-year").textContent = formatMoney(monthly * 12);
  $("#total-count").textContent = String(counted.length);
}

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
  handleFiles([new File([blob], "ubs-sample.csv")]);
}
$("#sample").addEventListener("click", loadSample);

// "Load other files" opens the same file picker as the drop box.
$("#again").addEventListener("click", () => input.click());

// A link ending in "#demo" opens the app with the sample already loaded,
// handy for showing it to someone (e.g. from the portfolio site).
if (location.hash === "#demo") loadSample();

// Register the service worker so the app works offline and can be installed.
// (Service workers only run over https or on localhost, not from file://.)
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  // .catch: some places (like previews inside other sites) don't allow it; the app still works.
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
