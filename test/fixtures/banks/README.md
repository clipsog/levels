# Fake bank pages for the auto-connect tests

Hand-written HTML that imitates common online-banking layouts. **Everything here is
made up**: the banks, names, account numbers, amounts and merchants are fictional.
No page was saved from a real bank, and no real bank site was opened to write them.

| Folder | Imitates |
|---|---|
| `maple/` | English, accounts table with links, transactions table with Withdrawals / Deposits / Balance columns, a credit card page with a single signed Amount column, a promo banner |
| `fleurdelys/` | French, account cards ("Solde 2 345,67 $"), transaction list items with "-45,67 $" amounts and a running balance, a hidden mobile duplicate |
| `spa/` | Single-page-app style: hashed CSS classes, `data-testid` containers, KOHO-style rows ("$4.50" out, "+$12.34" in, dates without a year) |
| `grid/` | ARIA grid (`role="table"`/`role="row"`), numeric DD/MM/YYYY dates |
| `login.html` | A sign-in page (password field) — must never count as signed in |
