#!/usr/bin/env bash
# Compiles and runs every unit / route test (no network, no database: the Supabase client is an in-memory fake).
#   lib/__tests__/run-tests.sh            run each suite once
#   lib/__tests__/run-tests.sh 5          run each suite 5 times (flake hunting)
# The route tests call the real handlers in app/api/**/route.ts; TypeScript errors that already exist in those
# route files do not block the run (the project type-check is tracked separately against a baseline).
set -u
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
OUT="${TEST_OUT:-/tmp/misr-tests}"
REPEAT="${1:-1}"
rm -rf "$OUT" && mkdir -p "$OUT"
cat > "$OUT/tsconfig.json" <<JSON
{
  "compilerOptions": {
    "target": "es2020", "module": "commonjs", "moduleResolution": "node", "esModuleInterop": true,
    "skipLibCheck": true, "strict": true, "resolveJsonModule": true, "jsx": "preserve",
    "baseUrl": "$REPO", "rootDir": "$REPO", "outDir": "$OUT/out",
    "paths": { "@/*": ["*"] }, "typeRoots": ["$REPO/node_modules/@types"], "types": ["node"]
  },
  "files": [
    "$REPO/lib/__tests__/payment-type.test.ts",
    "$REPO/lib/__tests__/invoicing.test.ts",
    "$REPO/lib/__tests__/returns.test.ts",
    "$REPO/lib/__tests__/invoicing-returns.test.ts",
    "$REPO/lib/__tests__/so-edit.test.ts",
    "$REPO/lib/__tests__/routes.test.ts",
    "$REPO/lib/__tests__/print-totals.test.ts",
    "$REPO/lib/__tests__/missing-items.test.ts",
    "$REPO/lib/__tests__/print-routes.test.ts",
    "$REPO/lib/__tests__/goods-receiving.test.ts",
    "$REPO/lib/__tests__/accounts-payable-payments.test.ts",
    "$REPO/lib/__tests__/po-status.test.ts",
    "$REPO/lib/__tests__/po-over-order.test.ts",
    "$REPO/lib/__tests__/costing.test.ts",
    "$REPO/lib/__tests__/transfers.test.ts",
    "$REPO/lib/__tests__/legacy-paths.test.ts",
    "$REPO/lib/__tests__/supplier-credits.test.ts",
    "$REPO/lib/__tests__/stock-hold.test.ts",
    "$REPO/lib/__tests__/po-edit.test.ts",
    "$REPO/lib/__tests__/notes.test.ts",
    "$REPO/lib/__tests__/so-overview.test.ts",
    "$REPO/lib/__tests__/ceo-chat.test.ts",
    "$REPO/lib/__tests__/eta.test.ts",
    "$REPO/lib/__tests__/eta2.test.ts",
    "$REPO/lib/__tests__/eta-address.test.ts",
    "$REPO/lib/__tests__/pr-chain.test.ts",
    "$REPO/lib/__tests__/review-fixes.test.ts",
    "$REPO/lib/__tests__/auth-core.test.ts",
    "$REPO/lib/__tests__/auth-routes.test.ts",
    "$REPO/lib/__tests__/auth-ui.test.ts",
    "$REPO/lib/__tests__/leftovers.test.ts",
    "$REPO/lib/__tests__/workflow-fixes.test.ts",
    "$REPO/lib/__tests__/consistency-fixes.test.ts",
    "$REPO/lib/__tests__/hardening.test.ts",
    "$REPO/lib/__tests__/decisions.test.ts",
    "$REPO/lib/__tests__/removals.test.ts",
    "$REPO/lib/__tests__/format.test.ts",
    "$REPO/lib/__tests__/status-badge.test.ts",
    "$REPO/lib/__tests__/approval-steps.test.ts",
    "$REPO/lib/__tests__/sidebar-groups.test.ts",
    "$REPO/lib/__tests__/ui-frame.test.ts",
    "$REPO/lib/__tests__/print-theme.test.ts",
    "$REPO/lib/__tests__/erp-blocks.test.ts",
    "$REPO/lib/__tests__/module-migration.test.ts",
    "$REPO/lib/__tests__/module-migration-1c.test.ts",
    "$REPO/lib/__tests__/a11y-scan.test.ts",
    "$REPO/lib/__tests__/p24-frame.test.ts",
    "$REPO/lib/__tests__/p24-sales.test.ts",
    "$REPO/lib/__tests__/p24-customers.test.ts",
    "$REPO/lib/__tests__/p24-finance.test.ts",
    "$REPO/lib/__tests__/p24-purchasing.test.ts",
    "$REPO/lib/__tests__/p24-inventory.test.ts",
    "$REPO/lib/__tests__/p24-overview.test.ts",
    "$REPO/lib/__tests__/p24-keys.test.ts",
    "$REPO/lib/__tests__/p24-residuals.test.ts",
    "$REPO/lib/__tests__/i18n-format.test.ts",
    "$REPO/lib/__tests__/i18n-coverage.test.ts",
    "$REPO/lib/__tests__/i18n-review-fixes.test.ts",
    "$REPO/lib/__tests__/toasts-arabic.test.ts",
    "$REPO/lib/__tests__/logic-fixes.test.ts",
    "$REPO/lib/__tests__/logic-fixes-b.test.ts",
    "$REPO/lib/__tests__/reports-views.test.ts",
    "$REPO/lib/__tests__/connections.test.ts",
    "$REPO/lib/__tests__/so-edit-all.test.ts",
    "$REPO/lib/__tests__/supplier-credit-po.test.ts",
    "$REPO/lib/__tests__/batch1-money-stock.test.ts",
    "$REPO/lib/__tests__/pending-window.test.ts",
    "$REPO/lib/__tests__/quotation-pdf-discount.test.ts",
    "$REPO/lib/__tests__/golive-fixes.test.ts",
    "$REPO/lib/__tests__/return-cost-credit.test.ts",
    "$REPO/lib/__tests__/party-edit-contacts.test.ts",
    "$REPO/lib/__tests__/po-cost.test.ts",
    "$REPO/lib/__tests__/reports-finance.test.ts",
    "$REPO/lib/__tests__/read-prices.test.ts",
    "$REPO/lib/__tests__/notification-counts.test.ts",
    "$REPO/lib/__tests__/hr-employees.test.ts",
    "$REPO/lib/__tests__/doc-numbers.test.ts",
    "$REPO/lib/__tests__/po-partial-bills.test.ts",
    "$REPO/lib/__tests__/maintenance-quick-invoice.test.ts",
    "$REPO/lib/__tests__/po-no-zero-bill.test.ts",
    "$REPO/lib/__tests__/line-order.test.ts",
    "$REPO/lib/__tests__/so-edit-keep-links.test.ts",
    "$REPO/lib/__tests__/sold-cost-quote-stock.test.ts",
    "$REPO/lib/__tests__/invoice-codes.test.ts",
    "$REPO/lib/__tests__/dp-returns-overview-po.test.ts",
    "$REPO/lib/__tests__/worker-sent-list.test.ts",
    "$REPO/lib/__tests__/vat-per-line.test.ts",
    "$REPO/lib/__tests__/pdf-phone-ltr.test.ts",
    "$REPO/lib/__tests__/quote-pictures.test.ts",
    "$REPO/lib/__tests__/eta-merge-lines.test.ts",
    "$REPO/lib/__tests__/invoice-email.test.ts",
    "$REPO/lib/__tests__/dp-not-received.test.ts",
    "$REPO/lib/__tests__/dp-signed-choice.test.ts",
    "$REPO/lib/__tests__/mobile-col-span.test.ts",
    "$REPO/lib/__tests__/dp-camera-not-due.test.ts",
    "$REPO/lib/__tests__/customer-po.test.ts",
    "$REPO/lib/__tests__/document-email.test.ts",
    "$REPO/lib/__tests__/search-fixes.test.ts",
    "$REPO/lib/__tests__/grn-refuse.test.ts",
    "$REPO/lib/__tests__/job-orders-sql.test.ts",
    "$REPO/lib/__tests__/job-orders-core.test.ts",
    "$REPO/lib/__tests__/job-orders-actions.test.ts",
    "$REPO/lib/__tests__/job-orders-slips.test.ts",
    "$REPO/lib/__tests__/job-orders-upload.test.ts",
    "$REPO/lib/__tests__/upload-link-kind.test.ts",
    "$REPO/lib/__tests__/job-orders-routes.test.ts",
    "$REPO/lib/__tests__/job-orders-access.test.ts",
    "$REPO/lib/__tests__/job-orders-slip-warnings.test.ts",
    "$REPO/lib/__tests__/job-orders-a2-sql.test.ts",
    "$REPO/lib/__tests__/job-orders-pricing.test.ts",
    "$REPO/lib/__tests__/job-orders-quote.test.ts",
    "$REPO/lib/__tests__/job-orders-holds.test.ts",
    "$REPO/lib/__tests__/job-orders-answer.test.ts",
    "$REPO/lib/__tests__/job-orders-quote-ui.test.ts",
    "$REPO/lib/__tests__/job-orders-print.test.ts",
    "$REPO/lib/__tests__/job-orders-a2b-sql.test.ts",
    "$REPO/lib/__tests__/job-orders-advances.test.ts",
    "$REPO/lib/__tests__/job-orders-purchases.test.ts",
    "$REPO/lib/__tests__/job-orders-stock-moves.test.ts",
    "$REPO/lib/__tests__/job-orders-installed-parts.test.ts",
    "$REPO/lib/__tests__/job-orders-close-money.test.ts",
    "$REPO/lib/__tests__/job-orders-paid-by-worker.test.ts",
    "$REPO/lib/__tests__/chat-markdown.test.ts",
    "$REPO/lib/__tests__/doc-counters-server-key.test.ts",
    "$REPO/lib/__tests__/job-orders-job-cost.test.ts",
    "$REPO/lib/__tests__/accountant-home-cards.test.ts",
    "$REPO/lib/__tests__/accountant-chat.test.ts",
    "$REPO/lib/__tests__/accountant-reports.test.ts",
    "$REPO/lib/__tests__/accountant-confirm.test.ts",
    "$REPO/lib/__tests__/accountant-home-ui.test.ts",
    "$REPO/lib/__tests__/assistant-v2.test.ts",
    "$REPO/lib/__tests__/advance-invoice.test.ts",
    "$REPO/lib/__tests__/attendance-rules.test.ts",
    "$REPO/lib/__tests__/attendance-adms.test.ts",
    "$REPO/lib/__tests__/attendance-ceo.test.ts",
    "$REPO/lib/__tests__/attendance-sql.test.ts",
    "$REPO/lib/__tests__/attendance-pay.test.ts",
    "$REPO/lib/__tests__/attendance-month.test.ts",
    "$REPO/lib/__tests__/attendance-sheets.test.ts",
    "$REPO/lib/__tests__/attendance-month-end.test.ts",
    "$REPO/lib/__tests__/attendance-advances.test.ts"
  ]
}
JSON
"$REPO/node_modules/.bin/tsc" -p "$OUT/tsconfig.json" > "$OUT/tsc.log" 2>&1
echo "compiled (tsc reported $(grep -c 'error TS' "$OUT/tsc.log") error line(s); new-file errors: $(grep 'error TS' "$OUT/tsc.log" | grep -E 'lib/(format|i18n-fallback|i18n-format|status-tone|approval-steps|nav-groups|returns|return-lines|so-edit|delivery-status|invoicing|print-totals|print-html|missing-items|missing-items-html|so-print-html|goods-receiving|ap-payments|ar-payments|po-status|po-over-order|stock-hold|dp-stock|dp-planned|customer-dp-chip|__tests__|dp-transitions|ap-mark-paid|ar-status|enums|parse-id|html-escape|upload-allowlist|supplier-credit-status|supplier-credit-apply|dp-allocate|return-credit|dashboard-figures|due-schedule|reports/finance)|components/layout/nav-config|finalize-cost/route|warehouse-transfers/complete/route' | wc -l))"
export NODE_PATH="$REPO/node_modules"
export REPO_ROOT="$REPO"
export HARDENING_GOLDEN_DIR="$REPO/lib/__tests__/fixtures/hardening"
status=0
for run in $(seq 1 "$REPEAT"); do
  for suite in payment-type invoicing returns invoicing-returns so-edit routes print-totals missing-items print-routes print-theme goods-receiving accounts-payable-payments po-status po-over-order costing transfers legacy-paths supplier-credits stock-hold review-fixes leftovers workflow-fixes consistency-fixes hardening decisions removals format status-badge approval-steps sidebar-groups ui-frame erp-blocks module-migration module-migration-1c a11y-scan p24-frame p24-sales p24-customers p24-finance p24-purchasing p24-inventory p24-overview p24-keys p24-residuals i18n-format i18n-coverage i18n-review-fixes toasts-arabic logic-fixes logic-fixes-b reports-views connections so-edit-all supplier-credit-po batch1-money-stock pending-window quotation-pdf-discount golive-fixes party-edit-contacts po-cost reports-finance return-cost-credit pr-chain read-prices notification-counts auth-core auth-routes auth-ui hr-employees doc-numbers po-partial-bills maintenance-quick-invoice po-no-zero-bill po-edit notes so-overview ceo-chat eta eta2 eta-address line-order so-edit-keep-links sold-cost-quote-stock invoice-codes dp-returns-overview-po worker-sent-list vat-per-line pdf-phone-ltr quote-pictures eta-merge-lines invoice-email dp-not-received dp-camera-not-due customer-po document-email search-fixes grn-refuse dp-signed-choice mobile-col-span job-orders-sql job-orders-core job-orders-actions job-orders-slips job-orders-upload upload-link-kind job-orders-routes job-orders-access job-orders-print job-orders-slip-warnings job-orders-a2-sql job-orders-pricing job-orders-quote job-orders-holds job-orders-answer job-orders-quote-ui job-orders-a2b-sql job-orders-advances job-orders-purchases job-orders-stock-moves job-orders-installed-parts job-orders-job-cost job-orders-close-money job-orders-paid-by-worker chat-markdown doc-counters-server-key accountant-home-cards accountant-chat accountant-confirm accountant-home-ui assistant-v2 accountant-reports advance-invoice attendance-rules attendance-adms attendance-ceo attendance-sql attendance-pay attendance-month attendance-sheets attendance-month-end attendance-advances; do
    result="$(node --test "$OUT/out/lib/__tests__/$suite.test.js" 2>&1)"
    line="$(echo "$result" | grep -E '^# (tests|pass|fail)' | tr '\n' ' ')"
    echo "run $run  $suite: $line"
    echo "$result" | grep -qE '^# fail 0' || { status=1; echo "$result" | grep -E '^not ok|error:' | head -10; }
  done
done
exit $status
