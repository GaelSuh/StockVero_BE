import { prisma } from '../db.js';
import { COUNTED_SALE_STATUSES } from './analytics/sales.js';

/**
 * Today's sales for one channel, shared by the dashboard and the sales list:
 * how many, revenue net of today's returns (as in Analytics), and the credit
 * still owed on all sales of the channel.
 */
export async function getSalesTodayStats(tenantId: string, mode: 'RETAIL' | 'WHOLESALE') {
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);

  const [countAndRevenue, returnedToday, creditOutstanding] = await Promise.all([
    (prisma as any).sale.aggregate({
      where: {
        tenantId,
        mode,
        status: { in: COUNTED_SALE_STATUSES },
        createdAt: { gte: todayStart },
      },
      _count: { id: true },
      _sum: { totalAmount: true },
    }),
    // Revenue is net of returns, counted on the day of the return (as in Analytics).
    (prisma as any).saleReturn.aggregate({
      where: { tenantId, createdAt: { gte: todayStart }, sale: { mode } },
      _sum: { refundAmount: true },
    }),
    (prisma as any).sale.aggregate({
      where: {
        tenantId,
        mode,
        status: { in: COUNTED_SALE_STATUSES },
        paymentStatus: { in: ['CREDIT', 'PARTIAL'] },
      },
      _sum: { amountOwed: true },
    }),
  ]);

  return {
    count: countAndRevenue._count.id ?? 0,
    revenue:
      Number(countAndRevenue._sum.totalAmount ?? 0) - Number(returnedToday._sum.refundAmount ?? 0),
    credit: Number(creditOutstanding._sum.amountOwed ?? 0),
  };
}
