# Abos

Find every subscription and recurring payment in your Swiss bank account, and see what they cost per month.

Drop in the CSV export from your e-banking. Abos looks for payments that repeat at a steady rhythm (weekly, monthly, quarterly, every six months, yearly) with a similar amount each time, and lists them with a monthly and yearly total.

**Your data never leaves your device.** The file is read by JavaScript in your browser tab. There is no server, no account and no tracking. The app can be installed and works offline.

**Use it:** https://marco0704s.github.io/abos/ · **Demo with sample data:** https://marco0704s.github.io/abos/#demo

![Screenshot](screenshot.png)

## Supported banks

| Bank | Status |
| --- | --- |
| UBS | Supported: the transaction export with categories (checked against a real file, Dec 2026) and the older e-banking layouts |
| PostFinance, Raiffeisen, ZKB, Revolut, Neon | Planned |

### How to export from UBS

E-banking → Accounts → open the account → Transactions → Export → CSV. Cover **13 months or more** so yearly payments show up twice. If UBS exports one month per file, export each month and drop all the files in together: Abos merges them and removes duplicates.

## How it works

| File | What it does |
| --- | --- |
| `js/csv.js` | Reads the file (UTF-8 or Windows-1252), splits it into rows, parses Swiss numbers and dates |
| `js/banks.js` | One reader per bank: finds the header row and turns each line into a transaction |
| `js/detect.js` | Groups payments by payee and checks the gaps between dates and the amounts |
| `js/app.js` | The page: drag and drop, the list, the totals |
| `sw.js` | Service worker: caches the app so it runs offline |

A payee counts as recurring when at least two thirds of the gaps between payments match one rhythm, and at least two thirds of the amounts are within 25% of the usual amount. That keeps Netflix in and grocery shopping out. If that fails, a looser test accepts "about one payment a month" (real phone bills arrive on different days). Payments are grouped by brand (the first word, or the shop after a PayPal/SumUp prefix), and a merchant that bills several prices, like Apple, is also checked one price at a time. Bank categories such as groceries and restaurants are skipped. If the next payment is overdue at the end of the file, it is marked "Probably ended" and left out of the total.

## Run it locally

Any static web server works, for example:

```sh
python3 -m http.server 8000
```

Then open http://localhost:8000. (Opening `index.html` directly also works, but offline mode needs a server.)

## Adding a bank

Copy `UbsReader` in `js/banks.js`, change the column names to the ones in your bank's export, and add it to `BANK_READERS`. Please include a made-up sample file in `sample/`.

## Privacy

The only thing stored in your browser is the list of payees you unticked, so the choice is remembered. No amounts, no transactions.

## Licence

MIT
