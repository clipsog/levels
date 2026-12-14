# Standard Transaction Format (Canonical Model)

Every bank provider normalizes its raw transactions into the **canonical model** defined in `scripts/bank-sync/model.mjs`. This single format flows through the sync pipeline, the local server, and the UI — no second copy exists.

## Canonical Fields

| Field | Type | Description |
|-------|------|-------------|
| `id` | `string` | Stable de-duplication ID: `<source>:<20-char-sha256>` of `date|amount|description|accountId`. Same inputs → same ID; re-sync adds nothing. |
| `accountId` | `string` | Provider's account identifier. |
| `date` | `string` | `YYYY-MM-DD` (ISO 8601 date, no time). |
| `amountCents` | `integer` | Integer cents; negative = money out (debit), positive = money in (credit). |
| `currency` | `string` | ISO 4217 code (defaults to `CAD`). |
| `merchant` | `string` | Cleaned display name (e.g., `"TIM HORTONS"` from `"TIM HORTONS #1234"`). Never empty. |
| `rawDescription` | `string` | Bank's original description with whitespace collapsed. |
| `category` | `object` | `{ primary, detailed, confidence }` — Plaid-compatible primary categories; `confidence` is `"high"`, `"medium"`, or `"low"`. |
| `source` | `string` | Provider ID (`"koho"`, `"td"`, etc.). |
| `sourceTxId` | `string \| null` | Bank's own transaction ID when exposed; otherwise `null`. |

## LinkedTx View (Server/UI)

The same object also carries derived fields used by the server (`server/linked.mjs`) and the UI (`src/linked.ts`):

| Field | Type | Derivation |
|-------|------|------------|
| `class` | `string` | Transaction class (default `"cash"`). |
| `amount` | `number` | Dollars (`amountCents / 100`). |
| `direction` | `string` | `"debit"` if `amount < 0`, else `"credit"`. |
| `name` | `string` | Same as `rawDescription`. |
| `description` | `string` | Same as `rawDescription`. |
| `pending` | `boolean` | `true` for pending transactions. |

## ID Generation

```js
canonicalTxId(source, accountId, { date, amountCents, rawDescription })
```

1. Normalize: `date`, `amountCents` → dollars with 2 decimals, `rawDescription` → trimmed/lowercased.
2. Key: `date|amount|description|accountId` joined by `|`.
3. Hash: SHA-256 of key, take first 20 hex chars.
4. Result: `${source}:${hash}`.

**Collision note:** Two transactions on the same account, same day, same amount, same description produce the same ID and collapse into one (same behavior as KOHO before).

## Category Auto-Assignment

`categorize(description, amountCents)` applies keyword rules (in `model.mjs:RULES`) in order:

- Transfers (e-transfer, Interac, virement) → `TRANSFER_IN` / `TRANSFER_OUT` (high confidence).
- Food, transport, merchandise, entertainment, utilities, medical, etc. (medium confidence).
- Unknown → `UNKNOWN` / `"Other"` in UI (low confidence).

The category can be overridden in the UI; overrides are preserved across re-syncs.

## Validation

`isCanonical(tx)` returns `true` only when every canonical field is present with the correct type.

## Deduplication

`dedupeById(txs)` keeps the first occurrence of each `id`, returns `{ list, removed }`.

## Files

- `scripts/bank-sync/model.mjs` — canonical model, ID, categorization, validation, dedupe.
- `scripts/bank-sync/shared.mjs` — `sha256Hex`, date helpers, atomic JSON writes.
- `scripts/bank-sync/providers/*.mjs` — each provider builds transactions with `makeTransaction()`.
- `server/linked.mjs` — merges canonical transactions into the `<profile>:linked` row (dedupe by `id`, pending→posted replacement, 183-day window).
- `src/linked.ts` — TypeScript types mirroring the canonical + LinkedTx fields.