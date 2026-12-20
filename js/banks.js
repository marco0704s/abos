// banks.js — one small "reader" per bank.
//
// Every bank exports its CSV a little differently. Each reader below knows
// how to recognise its bank's header row and how to turn one row into a
// plain transaction object that the rest of the app understands:
//
//   {
//     date:     Date,     // when the money moved
//     amount:   Number,   // negative = money out, positive = money in
//     currency: "CHF",
//     merchant: String,   // the best guess at who was paid
//     text:     String,   // the full description, for display
//     category: String,   // optional: the bank's own category, if it gives one
//   }
//
// To add a new bank (PostFinance, Raiffeisen, ZKB, Revolut, Neon...), copy
// the UBS reader, change the column names, and add it to BANK_READERS.

// Small helper: find the index of the first header that matches any of the
// given names (ignoring upper/lower case). Returns -1 if none match.
function findColumn(header, names) {
  const lower = header.map((h) => h.toLowerCase());
  for (const name of names) {
    const i = lower.indexOf(name.toLowerCase());
    if (i !== -1) return i;
  }
  return -1;
}

// ---------------------------------------------------------------------------
// UBS
// ---------------------------------------------------------------------------
// The UBS e-banking export starts with a few info lines (account number,
// IBAN, period...) and then a header row. Known header variants:
//
//  2022+ : Abschlussdatum;Abschlusszeit;Buchungsdatum;Valutadatum;Währung;
//          Belastung;Gutschrift;Einzelbetrag;Saldo;Transaktions-Nr.;
//          Beschreibung1;Beschreibung2;Beschreibung3;Fussnoten
//  older : ...;Buchungsdatum;Valuta;Beschreibung 1;Beschreibung 2;
//          Beschreibung 3;...;Einzelbetrag;Belastung;Gutschrift;Saldo
//
// Amounts are in "Belastung" (money out) and "Gutschrift" (money in).
// Some variants use a single signed column instead.
const UbsReader = {
  id: "ubs",
  name: "UBS",

  // Is this header row a UBS header?
  matches(header) {
    const hasDate = findColumn(header, ["Buchungsdatum", "Abschlussdatum"]) !== -1;
    const hasAmount =
      findColumn(header, ["Belastung", "Gutschrift", "Belastung/Gutschrift", "Betrag"]) !== -1;
    const hasText =
      findColumn(header, ["Beschreibung1", "Beschreibung 1", "Buchungstext"]) !== -1;
    return hasDate && hasAmount && hasText;
  },

  // Work out once which column holds what, then read every row with it.
  makeRowReader(header) {
    const col = {
      date: findColumn(header, ["Abschlussdatum", "Buchungsdatum", "Valutadatum", "Valuta"]),
      currency: findColumn(header, ["Währung", "Whg.", "Whg"]),
      debit: findColumn(header, ["Belastung"]),
      credit: findColumn(header, ["Gutschrift"]),
      signed: findColumn(header, ["Belastung/Gutschrift", "Betrag"]),
      desc1: findColumn(header, ["Beschreibung1", "Beschreibung 1", "Buchungstext"]),
      desc2: findColumn(header, ["Beschreibung2", "Beschreibung 2"]),
      desc3: findColumn(header, ["Beschreibung3", "Beschreibung 3"]),
    };

    return function readRow(cells) {
      const date = parseDate(cells[col.date]);
      if (!date) return null; // info lines, totals, empty lines

      // Work out the amount. Money out becomes negative.
      let amount = NaN;
      const debit = parseAmount(cells[col.debit]);
      const credit = parseAmount(cells[col.credit]);
      if (!Number.isNaN(debit) && debit !== 0) amount = -Math.abs(debit);
      else if (!Number.isNaN(credit) && credit !== 0) amount = Math.abs(credit);
      else if (col.signed !== -1) amount = parseAmount(cells[col.signed]);
      if (Number.isNaN(amount)) return null; // e.g. sub-lines of a collective order

      const d1 = cells[col.desc1] || "";
      const d2 = col.desc2 !== -1 ? cells[col.desc2] || "" : "";
      const d3 = col.desc3 !== -1 ? cells[col.desc3] || "" : "";

      return {
        date,
        amount,
        currency: (col.currency !== -1 && cells[col.currency]) || "CHF",
        // In UBS exports the first description is usually the payee,
        // e.g. "Netflix.com; Los Gatos" or "Swisscom (Schweiz) AG".
        merchant: d1 || d2,
        text: [d1, d2, d3].filter(Boolean).join(" · "),
      };
    };
  },
};

// ---------------------------------------------------------------------------
// UBS (newer export, from the transaction overview with categories)
// ---------------------------------------------------------------------------
// Checked against a real export (December 2026). Comma-separated, every cell
// in quotes, no info lines above the header:
//
//  "Transaktionsdatum","Konto- oder Kartennummer","Beschreibung",
//  "Einnahmen oder Ausgaben","Betrag","Währung","Kategorie"
//
// Dates look like "16.12.2026", amounts are signed ("-20.00"). Card payments
// end with the masked card number and expiry: "AVIA Tankstelle 4397XXXXXXXX0344 10/27".
// UBS also gives each line a category, which we use to skip groceries etc.
const UbsOverviewReader = {
  id: "ubs-overview",
  name: "UBS",

  matches(header) {
    return (
      findColumn(header, ["Transaktionsdatum"]) !== -1 &&
      findColumn(header, ["Beschreibung"]) !== -1 &&
      findColumn(header, ["Betrag"]) !== -1
    );
  },

  makeRowReader(header) {
    const col = {
      date: findColumn(header, ["Transaktionsdatum"]),
      text: findColumn(header, ["Beschreibung"]),
      amount: findColumn(header, ["Betrag"]),
      currency: findColumn(header, ["Währung"]),
      category: findColumn(header, ["Kategorie"]),
    };

    return function readRow(cells) {
      const date = parseDate(cells[col.date]);
      const amount = parseAmount(cells[col.amount]);
      if (!date || Number.isNaN(amount)) return null;

      const text = cells[col.text] || "";
      return {
        date,
        amount,
        currency: (col.currency !== -1 && cells[col.currency]) || "CHF",
        // Cut off the masked card number and expiry date at the end.
        merchant: text.replace(/\s+\d{4}X+\d{4}(\s+\d{2}\/\d{2})?\s*$/i, "").trim(),
        text,
        category: col.category !== -1 ? cells[col.category] : "",
      };
    };
  },
};

// The list of all readers the app tries, in order.
const BANK_READERS = [UbsReader, UbsOverviewReader];

// Take the raw CSV text, find which bank it is from, and return
// { bank, transactions }. Throws an Error with a friendly message if
// the file isn't recognised.
function readBankCsv(text) {
  const sep = guessSeparator(text);
  const rows = parseCsv(text, sep);

  // The header row is not always the first line (UBS puts account info
  // above it), so look through the first 40 rows for one a reader knows.
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    for (const reader of BANK_READERS) {
      if (reader.matches(rows[i])) {
        const readRow = reader.makeRowReader(rows[i]);
        const transactions = rows
          .slice(i + 1)
          .map(readRow)
          .filter((t) => t !== null);
        return { bank: reader.name, transactions };
      }
    }
  }
  throw new Error(
    "This file doesn't look like a bank export the app knows yet. Supported so far: " +
      BANK_READERS.map((r) => r.name).join(", ") + "."
  );
}
