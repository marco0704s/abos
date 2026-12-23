// pdf.js — read a UBS account statement PDF ("Kontobewegungen").
//
// A PDF has no rows and columns like a CSV: it only knows "put this text at
// this position on the page". So we:
//  1. let pdf.js (Mozilla's PDF reader, in vendor/pdfjs) give us every piece
//     of text with its position,
//  2. put pieces at the same height back together into lines,
//  3. look for lines that start with a date and contain an amount.
//
// pdf.js is about 1.7 MB, so it's only loaded when someone drops a PDF.
// Like everything else, the PDF is read in the browser and never uploaded.

// Step 1 and 2: PDF file -> array of text lines. Pieces with a visible gap
// between them are joined with two spaces, so columns stay apart.
async function pdfToLines(file) {
  const base = document.baseURI;
  const pdfjs = await import(new URL("vendor/pdfjs/pdf.min.mjs", base).href);
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("vendor/pdfjs/pdf.worker.min.mjs", base).href;

  const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  const lines = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    lines.push(...itemsToLines(content.items));
  }
  return lines;
}

// Turn pdf.js text pieces into lines (kept separate so it can be tested alone).
function itemsToLines(items) {
  // Group pieces by height on the page (y), allowing 2 points of wobble.
  const rows = [];
  for (const it of items) {
    if (!it.str || !it.str.trim()) continue;
    const x = it.transform[4];
    const y = it.transform[5];
    let row = rows.find((r) => Math.abs(r.y - y) < 2);
    if (!row) rows.push((row = { y, parts: [] }));
    row.parts.push({ x, end: x + (it.width || 0), str: it.str });
  }
  // Top of the page first (in PDFs, y grows upwards), then left to right.
  rows.sort((a, b) => b.y - a.y);
  return rows.map((row) => {
    row.parts.sort((a, b) => a.x - b.x);
    let line = "";
    let lastEnd = null;
    for (const part of row.parts) {
      if (lastEnd !== null) line += part.x - lastEnd > 6 ? "  " : part.x - lastEnd > 1 ? " " : "";
      line += part.str;
      lastEnd = part.end;
    }
    return line.trim();
  });
}

// Step 3: lines -> transactions. A booking looks like
//   "19.12.2026  COOP-1905 ZH  -4.60  19.12.2026  4'274.52"
// followed by a few lines with more description, until the next booking.
function parseUbsPdfLines(lines) {
  const BOOKING = /^(\d{2}\.\d{2}\.\d{4})\s{2,}(.+?)\s{2,}(-?[\d']+\.\d{2})\s{2,}(\d{2}\.\d{2}\.\d{4})/;
  const ONLY_DATE = /^\d{2}\.\d{2}\.\d{4}$/;
  const PAGE_END = /^(Angezeigt|Seite \d|Page \d|Kontobewegungen|Filterkriterien|Abschluss$|Buchungsdatum)/;

  const transactions = [];
  let current = null;
  for (const line of lines) {
    const m = line.match(BOOKING);
    if (m) {
      const desc = m[2].trim();
      current = {
        date: parseDate(m[1]),
        amount: parseAmount(m[3]),
        currency: "CHF",
        merchant: cleanMerchant(desc),
        text: desc,
      };
      transactions.push(current);
      continue;
    }
    // Extra description lines belong to the booking above them.
    if (current && !ONLY_DATE.test(line) && !PAGE_END.test(line) && line.length < 120) {
      current.text += " · " + line;
    } else if (PAGE_END.test(line)) {
      current = null;
    }
  }
  return transactions.filter((t) => t.date && !Number.isNaN(t.amount));
}

// The whole thing: PDF file -> { bank, transactions }, like readBankCsv.
async function readBankPdf(file) {
  const lines = await pdfToLines(file);
  const transactions = parseUbsPdfLines(lines);
  if (transactions.length === 0) {
    throw new Error(
      "No payments found in this PDF. PDFs only work for UBS statements (Kontobewegungen) so far. For other banks, please use the CSV export."
    );
  }
  return { bank: "UBS (PDF)", transactions };
}
