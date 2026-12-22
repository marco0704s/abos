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
        merchant: cleanMerchant(text),
        text,
        category: col.category !== -1 ? cells[col.category] : "",
      };
    };
  },
};

// ---------------------------------------------------------------------------
// Helpers shared by the readers below
// ---------------------------------------------------------------------------

// Card payments often carry the card number, purchase date and words like
// "KAUF/DIENSTLEISTUNG" around the shop name. This cuts all of that away so
// "KAUF/DIENSTLEISTUNG VOM 03.12.2026 KARTEN NR. XXXX1234 NETFLIX.COM LOS GATOS"
// becomes "NETFLIX.COM LOS GATOS".
function cleanMerchant(text) {
  let s = (text || "").trim();
  // Everything up to and including a card number goes ("KARTEN NR. XXXX1234 ").
  s = s.replace(/^.*?\b(karten nr\.|karte nr\.|carte n°|carta n\.|card no\.)\s*[x\d* ]*\d{4},?\s*/i, "");
  // Masked card number at the end ("... 4397XXXXXXXX0344 10/27").
  s = s.replace(/\s+\d{4}X+\d{4}(\s+\d{2}\/\d{2})?\s*$/i, "");
  // How-it-was-paid words at the start ("LASTSCHRIFT Swisscom", "Belastung eBill: Sunrise").
  s = s.replace(/^(lastschrift|débit direct|addebito diretto|direct debit|e-finance|twint|dauerauftrag|gutschrift von)\s+/i, "");
  s = s.replace(/^(zahlung|kauf|einkauf)\s+(debitkarte|kreditkarte|karte|twint)\s+/i, "");
  s = s.replace(/^(belastung|zahlung|dauerauftrag)[^:]{0,30}:\s*/i, "");
  return s.trim();
}

// Read an amount that may be split into a "money in" and a "money out" column,
// or given as one signed column. Money out always comes back negative.
function readAmount(cells, col) {
  const debit = parseAmount(cells[col.debit]);
  const credit = parseAmount(cells[col.credit]);
  if (!Number.isNaN(debit) && debit !== 0) return -Math.abs(debit);
  if (!Number.isNaN(credit) && credit !== 0) return Math.abs(credit);
  if (col.signed !== undefined && col.signed !== -1) return parseAmount(cells[col.signed]);
  return NaN;
}

// ---------------------------------------------------------------------------
// PostFinance
// ---------------------------------------------------------------------------
// Not yet checked against a real export. Built from published samples:
//  2016–2023: Buchungsdatum;Avisierungstext;Gutschrift;Lastschrift;Valuta;Saldo
//             (sometimes "Gutschrift in CHF" / "Lastschrift in CHF")
//  2024+    : Datum;Bewegungstyp;Avisierungstext;Gutschrift in CHF;Lastschrift in CHF;Label;Kategorie
//  card     : Rechnungsperiode;Buchungsdatum;Einkaufsdatum;Buchungsdetails;Gutschrift in CHF;Lastschrift in CHF
// Also in French, Italian and English. Info lines (IBAN, period...) come first.
const PostFinanceReader = {
  id: "postfinance",
  name: "PostFinance",

  matches(header) {
    const text = findColumn(header, ["Avisierungstext", "Texte de notification", "Testo di avviso", "Notification text", "Buchungsdetails"]);
    const money = findColumn(header, ["Lastschrift in CHF", "Lastschrift", "Débit en CHF", "Addebito in CHF", "Debit in CHF"]);
    return text !== -1 && money !== -1;
  },

  makeRowReader(header) {
    const col = {
      // For card statements the purchase date is the real date of the payment.
      date: findColumn(header, ["Einkaufsdatum", "Buchungsdatum", "Datum", "Date de comptabilisation", "Date", "Data"]),
      text: findColumn(header, ["Avisierungstext", "Texte de notification", "Testo di avviso", "Notification text", "Buchungsdetails"]),
      credit: findColumn(header, ["Gutschrift in CHF", "Gutschrift", "Crédit en CHF", "Accredito in CHF", "Credit in CHF"]),
      debit: findColumn(header, ["Lastschrift in CHF", "Lastschrift", "Débit en CHF", "Addebito in CHF", "Debit in CHF"]),
      category: findColumn(header, ["Kategorie", "Catégorie", "Categoria", "Category"]),
    };
    return function readRow(cells) {
      const date = parseDate(cells[col.date]);
      const amount = readAmount(cells, col);
      if (!date || Number.isNaN(amount)) return null;
      const text = cells[col.text] || "";
      return { date, amount, currency: "CHF", merchant: cleanMerchant(text), text, category: cells[col.category] || "" };
    };
  },
};

// ---------------------------------------------------------------------------
// ZKB (Zürcher Kantonalbank)
// ---------------------------------------------------------------------------
// Not yet checked against a real export. Known headers (2026):
//  Datum;Buchungstext;Whg;Betrag Detail;ZKB-Referenz;Referenznummer;
//  Belastung CHF;Gutschrift CHF;Valuta;Saldo CHF;Zahlungszweck;Details
// Older exports have fewer columns. "Betrag Detail" lines are the parts of a
// collective payment; the total is on its own line, so we skip the parts.
const ZkbReader = {
  id: "zkb",
  name: "ZKB",

  matches(header) {
    const hasZkb = findColumn(header, ["ZKB-Referenz", "Betrag Detail"]) !== -1;
    const hasMoney = findColumn(header, ["Belastung CHF", "Belastung"]) !== -1;
    return hasZkb && hasMoney && findColumn(header, ["Buchungstext"]) !== -1;
  },

  makeRowReader(header) {
    const col = {
      date: findColumn(header, ["Datum"]),
      text: findColumn(header, ["Buchungstext"]),
      purpose: findColumn(header, ["Zahlungszweck"]),
      debit: findColumn(header, ["Belastung CHF", "Belastung"]),
      credit: findColumn(header, ["Gutschrift CHF", "Gutschrift"]),
      currency: findColumn(header, ["Whg"]),
    };
    return function readRow(cells) {
      const date = parseDate(cells[col.date]);
      const amount = readAmount(cells, col);
      if (!date || Number.isNaN(amount)) return null;
      const text = cells[col.text] || "";
      const purpose = col.purpose !== -1 ? cells[col.purpose] || "" : "";
      return {
        date,
        amount,
        currency: (col.currency !== -1 && cells[col.currency]) || "CHF",
        merchant: cleanMerchant(text),
        text: [text, purpose].filter(Boolean).join(" · "),
      };
    };
  },
};

// ---------------------------------------------------------------------------
// Raiffeisen
// ---------------------------------------------------------------------------
// Not yet checked against a real export. Known headers:
//  2026      : Datum;Valuta;Details;Währung;Betrag;Betrag in CHF
//  2018–2024 : IBAN;Booked At;Text;(Details;)Credit/Debit Amount;Balance;Valuta Date
// Amounts are signed: negative means money out.
const RaiffeisenReader = {
  id: "raiffeisen",
  name: "Raiffeisen",

  matches(header) {
    const old = findColumn(header, ["Booked At"]) !== -1 && findColumn(header, ["Credit/Debit Amount"]) !== -1;
    const current = findColumn(header, ["Betrag in CHF"]) !== -1 && findColumn(header, ["Details"]) !== -1 && findColumn(header, ["Valuta"]) !== -1;
    return old || current;
  },

  makeRowReader(header) {
    const col = {
      date: findColumn(header, ["Booked At", "Datum"]),
      text: findColumn(header, ["Text", "Details"]),
      details: findColumn(header, ["Details"]),
      // Prefer the amount in francs, so a payment in euros still adds up right.
      amount: findColumn(header, ["Betrag in CHF", "Credit/Debit Amount", "Betrag"]),
    };
    if (col.details === col.text) col.details = -1;
    return function readRow(cells) {
      const date = parseDate(cells[col.date]);
      const amount = parseAmount(cells[col.amount]);
      if (!date || Number.isNaN(amount)) return null;
      const text = cells[col.text] || "";
      const details = col.details !== -1 ? cells[col.details] || "" : "";
      return { date, amount, currency: "CHF", merchant: cleanMerchant(text), text: [text, details].filter(Boolean).join(" · ") };
    };
  },
};

// ---------------------------------------------------------------------------
// Revolut
// ---------------------------------------------------------------------------
// Statement export (Account → Statement → Excel/CSV). Comma-separated:
//  Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance
// Dates look like "2026-12-03 10:15:00", amounts are signed. Only "COMPLETED"
// lines really happened; currency exchanges inside Revolut aren't payments.
const RevolutReader = {
  id: "revolut",
  name: "Revolut",

  matches(header) {
    return findColumn(header, ["Started Date"]) !== -1 && findColumn(header, ["State"]) !== -1;
  },

  makeRowReader(header) {
    const col = {
      type: findColumn(header, ["Type"]),
      date: findColumn(header, ["Completed Date", "Started Date"]),
      started: findColumn(header, ["Started Date"]),
      text: findColumn(header, ["Description"]),
      amount: findColumn(header, ["Amount"]),
      fee: findColumn(header, ["Fee"]),
      currency: findColumn(header, ["Currency"]),
      state: findColumn(header, ["State"]),
    };
    return function readRow(cells) {
      const state = (cells[col.state] || "").toUpperCase();
      if (state && state !== "COMPLETED") return null;
      if ((cells[col.type] || "").toUpperCase() === "EXCHANGE") return null;
      const date = parseDate(cells[col.date]) || parseDate(cells[col.started]);
      let amount = parseAmount(cells[col.amount]);
      if (!date || Number.isNaN(amount)) return null;
      const fee = parseAmount(cells[col.fee]);
      if (!Number.isNaN(fee) && amount < 0) amount -= Math.abs(fee); // the fee is part of the cost
      const text = cells[col.text] || "";
      return { date, amount, currency: cells[col.currency] || "CHF", merchant: cleanMerchant(text), text };
    };
  },
};

// ---------------------------------------------------------------------------
// Neon
// ---------------------------------------------------------------------------
// Checked against published samples. Semicolon-separated, all in quotes:
//  "Date";"Amount";"Original amount";"Original currency";"Exchange rate";
//  "Description";"Subject";"Category";"Tags";"Wise";"Spaces"
// Dates look like "2026-12-03", amounts are signed and in CHF.
const NeonReader = {
  id: "neon",
  name: "Neon",

  matches(header) {
    return findColumn(header, ["Original amount"]) !== -1 && findColumn(header, ["Exchange rate"]) !== -1;
  },

  makeRowReader(header) {
    const col = {
      date: findColumn(header, ["Date"]),
      amount: findColumn(header, ["Amount"]),
      text: findColumn(header, ["Description"]),
      subject: findColumn(header, ["Subject"]),
      category: findColumn(header, ["Category"]),
    };
    return function readRow(cells) {
      const date = parseDate(cells[col.date]);
      const amount = parseAmount(cells[col.amount]);
      if (!date || Number.isNaN(amount)) return null;
      const text = cells[col.text] || "";
      const subject = col.subject !== -1 ? cells[col.subject] || "" : "";
      return {
        date,
        amount,
        currency: "CHF",
        merchant: cleanMerchant(text),
        text: [text, subject].filter(Boolean).join(" · "),
        category: cells[col.category] || "",
      };
    };
  },
};

// ---------------------------------------------------------------------------
// Any other bank (best effort)
// ---------------------------------------------------------------------------
// Many smaller banks (cantonal banks, Migros Bank...) export something like
// "Datum;Buchungstext;Betrag;Valuta". If no reader above matched, we look for
// a date column, a text column and an amount (one signed column, or a
// money-out and a money-in column) by their usual names.
const GenericReader = {
  id: "generic",
  name: "your bank",

  columns(header) {
    return {
      date: findColumn(header, ["Datum", "Buchungsdatum", "Date", "Booking date", "Transaction date", "Valuta", "Data"]),
      text: findColumn(header, ["Buchungstext", "Text", "Beschreibung", "Description", "Details", "Libellé", "Empfänger", "Payee", "Merchant"]),
      debit: findColumn(header, ["Belastung", "Belastung CHF", "Lastschrift", "Debit", "Soll", "Ausgaben"]),
      credit: findColumn(header, ["Gutschrift", "Gutschrift CHF", "Credit", "Haben", "Einnahmen"]),
      signed: findColumn(header, ["Betrag", "Betrag CHF", "Amount", "Montant", "Importo"]),
    };
  },

  matches(header) {
    const col = this.columns(header);
    const hasMoney = col.signed !== -1 || col.debit !== -1;
    return col.date !== -1 && col.text !== -1 && hasMoney;
  },

  makeRowReader(header) {
    const col = this.columns(header);
    return function readRow(cells) {
      const date = parseDate(cells[col.date]);
      const amount = readAmount(cells, col);
      if (!date || Number.isNaN(amount)) return null;
      const text = cells[col.text] || "";
      return { date, amount, currency: "CHF", merchant: cleanMerchant(text), text };
    };
  },
};

// The list of all readers the app tries, in order. The specific banks come
// first; the best-effort reader is the last resort.
const BANK_READERS = [
  UbsReader,
  UbsOverviewReader,
  PostFinanceReader,
  ZkbReader,
  RaiffeisenReader,
  RevolutReader,
  NeonReader,
  GenericReader,
];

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
      [...new Set(BANK_READERS.filter((r) => r !== GenericReader).map((r) => r.name))].join(", ") + "."
  );
}
