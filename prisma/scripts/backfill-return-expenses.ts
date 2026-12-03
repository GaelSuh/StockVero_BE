/**
 * Backfill script: book the missing "Sale Return" expense for refunds on
 * credit sales.
 *
 * A refund used to reverse only the cash handed back. The part that cleared the
 * customer's debt was never booked, so the sale's income (booked in full on the
 * day of the sale) kept counting in the finance net. This adds the missing
 * amount, dated on the return's own day, and takes it off the balance.
 *
 * Safe to re-run: it only books what a return's expenses still lack.
 *
 * Usage:
 *   npm run backfill:return-expenses -- --dry-run      # list only, write nothing
 *   npm run backfill:return-expenses                   # all tenants
 *   npm run backfill:return-expenses -- --tenant=<id>  # one tenant
 */

import 'dotenv/config';
import { prisma } from '../../src/db.js';
import { applyExpense } from '../../src/services/balanceService.js';

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const tenantId = process.argv.find((a) => a.startsWith('--tenant='))?.split('=')[1];

  const returns = await (prisma as any).saleReturn.findMany({
    where: { returnType: 'REFUND', refundAmount: { gt: 0 }, ...(tenantId ? { tenantId } : {}) },
    select: { id: true, tenantId: true, refundAmount: true, createdAt: true, sale: { select: { saleNumber: true, mode: true } } },
  });

  let fixed = 0;
  let total = 0;
  for (const r of returns) {
    const booked = await prisma.transaction.aggregate({
      where: { tenantId: r.tenantId, entityId: r.id, type: 'EXPENSE' },
      _sum: { amount: true },
    });
    const missing = Number(r.refundAmount) - Number(booked._sum.amount ?? 0);
    if (missing < 0.01) continue;
    fixed += 1;
    total += missing;
    console.log(`${dryRun ? 'would book' : 'booking'} ${missing} on sale #${r.sale.saleNumber} (tenant ${r.tenantId})`);
    if (dryRun) continue;
    await prisma.$transaction(async (tx) => {
      await tx.transaction.create({
        data: {
          tenantId: r.tenantId,
          type: 'EXPENSE',
          status: 'ACCEPTED',
          amount: missing,
          currency: 'XAF',
          description: `Return on Sale #${r.sale.saleNumber}`,
          category: 'Sale Return',
          moduleRef: r.sale.mode === 'WHOLESALE' ? 'wholesale_sales' : 'retail_sales',
          entityId: r.id,
          isAutomatic: true,
          recordedAt: r.createdAt,
        },
      });
      await applyExpense(r.tenantId, missing, tx);
    });
  }

  console.log(`\n✅  ${dryRun ? 'Dry run: ' : ''}${fixed} of ${returns.length} refunds ${dryRun ? 'need' : 'got'} an expense, ${total} in all.`);
}

main()
  .catch((err) => {
    console.error('❌  Backfill failed:', err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
