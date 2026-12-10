# ISHAARA Backend — Phase 6 Payment Reconciliation Design

## 1. Workflow

1. **Retrieve Platform Records:** Queries `PaymentTransaction` rows matching `providerName`, `currency`, and `[periodStart, periodEnd]`.
2. **Compare Gateway Statement:** Indexes gateway-reported transactions by `providerOrderId`.
3. **Detect Discrepancies:**
   - `MISSING_IN_PLATFORM`: Gateway reported a transaction missing in ISHAARA.
   - `MISSING_IN_GATEWAY`: Platform has a non-`CREATED` payment absent from gateway export.
   - `AMOUNT_MISMATCH`: `platform.amountMinorUnits != gateway.amountMinorUnits`.
   - `CURRENCY_MISMATCH`: Currencies differ.
   - `STATUS_MISMATCH`: Platform and gateway capture/failure states diverge.
4. **Persist Reconciliation Run & Items:** Creates `FinancialReconciliation` + `ReconciliationDiscrepancy` records and writes an `AdminActionLog`.
5. **Discrepancy Resolution (`POST /api/v1/reconciliation/discrepancies/:discrepancyId/resolve`):**
   - Authorized strictly by `platform:reconciliation:resolve` (`FINANCE_OPERATOR` or explicit grant).
   - Supports `UNDER_REVIEW`, `RESOLVED_NO_ACTION`, `DISMISSED`, and `RESOLVED_COMPENSATED`.
   - When `RESOLVED_COMPENSATED` is chosen, requires `compensatingAdjustment` and atomically posts a balanced `LedgerJournalEntry` (`referenceType = RECONCILIATION_ADJUSTMENT`), linking `compensatingJournalEntryId` without ever creating fake `PaymentTransaction` captures or mutating historical ledger rows.
