/**
 * Read-only mode: Levels shows only synced bank data (accounts, balances,
 * transactions) plus the Sync button and the lock screen.
 *
 * Set READ_ONLY to false to bring back every manual view (Overview, Accounts,
 * Cash flow, Budget, Debt, Credit, Investing) and their edit forms. Nothing is
 * deleted — the views, their handlers and the saved data in state-default.json
 * are all still there, just hidden behind this one flag.
 */
export const READ_ONLY = true
