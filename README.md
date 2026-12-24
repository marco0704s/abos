# Abos

Find every subscription and recurring payment in your Swiss bank account, and see what they cost per month.

Pick your bank, then drop in the CSV export from your e-banking (or, for UBS, the PDF statement). Abos looks for payments that repeat at a steady rhythm (weekly, monthly, every two months, quarterly, every six months, yearly) with a similar amount each time, and lists them with a monthly and yearly total.

**Fixed costs apart:** rent, insurance, electricity and taxes repeat too, but you can't just cancel them. Abos lists them separately, so the big number shows only what you could change. Guessed wrong? Open the row and move it.

**Remember and compare:** if you allow it, Abos keeps your payments on your device. Next month, add just the newest export and it tells you what's new, what got more expensive and what stopped.

**What if I cancel?** Mark the subscriptions you could live without and see what you'd save per month and per year.

**Calendar reminders:** one button downloads a calendar file with every subscription as a repeating event and a reminder two days before.

**Your data never leaves your device.** The file is read by JavaScript in your browser tab. There is no server, no account and no tracking. The app can be installed and works offline.

Try it with sample data: open the app with `#demo` at the end of the address.

## Supported banks

| Bank | Status |
| --- | --- |
| UBS | Supported, checked against a real export (Dec 2026). Older e-banking layouts too. The PDF statement ("Kontobewegungen") works as well; note UBS limits a PDF to 500 bookings |
| PostFinance | Supported (e-finance export, 2016 and 2024+ layouts, DE/FR/IT/EN, and the credit card export). Built from published samples, not yet checked against a real file |
| ZKB | Supported (2009 to 2026 layouts). Built from published descriptions, not yet checked against a real file |
| Raiffeisen | Supported (2018–2024 and 2026 layouts). Built from published descriptions, not yet checked against a real file |
| Revolut | Supported (account statement CSV). Only completed payments count; currency exchanges are skipped |
| Neon | Supported (CSV export). Built from published samples |
| Other banks | Best effort: any CSV with a date, a description and an amount column, e.g. `Datum;Buchungstext;Betrag;Valuta` |

Have an export from one of the "not yet checked" banks? Opening an issue with the header line and a few lines with made-up names and amounts helps a lot.

### How to export from UBS

E-banking → Accounts → open the account → Transactions → Export → CSV. Cover **13 months or more** so yearly payments show up twice. If UBS exports one month per file, export each month and drop all the files in together: Abos merges them and removes duplicates.

## How it works

| File | What it does |
| --- | --- |
| `js/csv.js` | Reads the file (UTF-8 or Windows-1252), splits it into rows, parses Swiss numbers and dates |
| `js/banks.js` | One reader per bank: finds the header row and turns each line into a transaction |
| `js/detect.js` | Groups payments by payee and checks the gaps between dates and the amounts |
| `js/fixed.js` | Tells fixed costs (rent, insurance, electricity) apart from subscriptions |
| `js/storage.js` | Remembers transactions on this device (only if you agree) and works out what changed |
| `js/calendar.js` | Builds the .ics calendar file |
| `js/pdf.js` | Reads UBS PDF statements with pdf.js (loaded only when a PDF is dropped) |
| `js/app.js` | The page: drag and drop, the list, the totals |
| `sw.js` | Service worker: caches the app so it runs offline |

A payee counts as recurring when at least two thirds of the gaps between payments match one rhythm, and at least two thirds of the amounts are within 25% of the usual amount. That keeps Netflix in and grocery shopping out. If that fails, a looser test accepts "about one payment a month" (real phone bills arrive on different days). Payments are grouped by brand (the first word, or the shop after a PayPal/SumUp prefix), and a merchant that bills several prices, like Apple, is also checked one price at a time. Bank categories such as groceries and restaurants are skipped, and so are names like "Cafeteria" or "Coiffeur". If the next payment is overdue at the end of the file, it is marked "Probably ended" and left out of the total.

## Run it locally

Any static web server works, for example:

```sh
python3 -m http.server 8000
```

Then open http://localhost:8000. (Opening `index.html` directly also works, but offline mode needs a server.)

## Adding a bank

Copy `UbsReader` in `js/banks.js`, change the column names to the ones in your bank's export, and add it to `BANK_READERS`. Please include a made-up sample file in `sample/`.

## Privacy

Nothing is ever uploaded. Abos asks before it saves anything; if you say yes, your transactions are kept in this browser's local storage on this device only. "Forget my saved data" deletes everything.

## Licence

MIT. Includes [pdf.js](https://mozilla.github.io/pdf.js/) by Mozilla (Apache 2.0) in `vendor/pdfjs/` and the font [Inter Tight](https://github.com/rsms/inter-tight) (SIL Open Font License) in `fonts/`.
