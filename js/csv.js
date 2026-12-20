// csv.js — small helpers for reading bank CSV files.
// Everything here runs in the browser. No file ever leaves the computer.

// Read a File object as text. Swiss banks often export in "Windows-1252"
// (old Windows encoding) instead of UTF-8, so umlauts like "ä" would look
// broken. We first try strict UTF-8, and if that fails we fall back.
async function readFileAsText(file) {
  const bytes = await file.arrayBuffer();
  try {
    // fatal: true makes the decoder throw on invalid UTF-8 instead of guessing.
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (e) {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

// Guess the separator by counting which character appears most in the
// first few lines. Swiss banks mostly use ";" but some use "," or tabs.
function guessSeparator(text) {
  const sample = text.split(/\r?\n/).slice(0, 30).join("\n");
  const candidates = [";", ",", "\t"];
  let best = ";";
  let bestCount = -1;
  for (const sep of candidates) {
    const count = sample.split(sep).length - 1;
    if (count > bestCount) {
      best = sep;
      bestCount = count;
    }
  }
  return best;
}

// Turn CSV text into an array of rows, where each row is an array of cells.
// This handles quoted cells like "Netflix.com; Los Gatos" that contain the
// separator or line breaks inside the quotes.
function parseCsv(text, sep) {
  // Remove the invisible "byte order mark" some programs put at the start.
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"'; // two quotes in a row mean one literal quote
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === sep) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++; // Windows line ending
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  // Last line may not end with a line break.
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  // Trim spaces around every cell.
  return rows.map((r) => r.map((c) => c.trim()));
}

// Parse a Swiss-style number: "1'234.50", "-15.90", "1 234,50", "15.90-".
// Returns NaN when the cell is empty or not a number.
function parseAmount(value) {
  if (value == null) return NaN;
  let s = String(value).trim();
  if (s === "") return NaN;

  let negative = false;
  if (s.endsWith("-")) {
    negative = true;
    s = s.slice(0, -1);
  }
  // Remove thousands separators: apostrophes (normal and typographic) and spaces.
  s = s.replace(/['’\s]/g, "");
  // If a comma is used as the decimal mark (and there is no dot), switch it.
  if (s.includes(",") && !s.includes(".")) s = s.replace(",", ".");
  s = s.replace(/,/g, "");

  const n = Number(s);
  if (Number.isNaN(n)) return NaN;
  return negative ? -Math.abs(n) : n;
}

// Parse a date written as "31.12.2024", "31.12.24" or "2024-12-31".
// Returns a Date at midnight local time, or null.
function parseDate(value) {
  if (!value) return null;
  const s = String(value).trim();

  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));

  m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})/);
  if (m) {
    let year = Number(m[3]);
    if (year < 100) year += 2000; // "24" means 2024
    return new Date(year, Number(m[2]) - 1, Number(m[1]));
  }
  return null;
}
