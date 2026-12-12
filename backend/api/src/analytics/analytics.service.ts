import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';

const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Operational snapshot for one hospital. Every query is filtered by
   * hospitalId, so a hospital never sees another hospital's numbers.
   * "Today" uses the server's local time zone.
   */
  async overview(hospitalId: string | null) {
    if (!hospitalId) throw new ForbiddenException('No hospital context');

    const now = new Date();
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
    const endOfToday = new Date(startOfToday.getTime() + DAY_MS);
    const in7Days = new Date(startOfToday.getTime() + 7 * DAY_MS);
    const since30Days = new Date(now.getTime() - 30 * DAY_MS);

    const [
      patientsTotal,
      patientsNew,
      apptToday,
      apptUpcoming,
      labPending,
      labUrgentPending,
      rxPending,
      medicines,
      bedGroups,
      activeAdmissions,
      pendingInvoices,
      pendingSums,
      collected,
    ] = await Promise.all([
      this.prisma.patient.count({ where: { hospitalId } }),
      this.prisma.patient.count({
        where: { hospitalId, createdAt: { gte: since30Days } },
      }),
      this.prisma.appointment.groupBy({
        by: ['status'],
        where: { hospitalId, startsAt: { gte: startOfToday, lt: endOfToday } },
        _count: { _all: true },
      }),
      this.prisma.appointment.count({
        where: {
          hospitalId,
          status: 'SCHEDULED',
          startsAt: { gte: now, lt: in7Days },
        },
      }),
      this.prisma.labOrder.count({
        where: { hospitalId, status: { in: ['ORDERED', 'IN_PROGRESS'] } },
      }),
      this.prisma.labOrder.count({
        where: {
          hospitalId,
          priority: 'URGENT',
          status: { in: ['ORDERED', 'IN_PROGRESS'] },
        },
      }),
      this.prisma.prescription.count({
        where: { hospitalId, status: 'PENDING' },
      }),
      this.prisma.medicine.findMany({
        where: { hospitalId },
        select: {
          id: true,
          name: true,
          unit: true,
          quantity: true,
          reorderAt: true,
        },
        orderBy: { name: 'asc' },
      }),
      this.prisma.bed.groupBy({
        by: ['status'],
        where: { hospitalId },
        _count: { _all: true },
      }),
      this.prisma.admission.count({
        where: { hospitalId, dischargedAt: null },
      }),
      this.prisma.invoice.count({ where: { hospitalId, status: 'PENDING' } }),
      this.prisma.invoice.aggregate({
        where: { hospitalId, status: 'PENDING' },
        _sum: { total: true, paidAmount: true },
      }),
      this.prisma.payment.aggregate({
        where: { hospitalId, createdAt: { gte: since30Days } },
        _sum: { amount: true },
      }),
    ]);

    const today = { SCHEDULED: 0, COMPLETED: 0, CANCELLED: 0, NO_SHOW: 0 };
    let todayTotal = 0;
    for (const g of apptToday) {
      today[g.status] = g._count._all;
      todayTotal += g._count._all;
    }

    const beds = { AVAILABLE: 0, OCCUPIED: 0, MAINTENANCE: 0 };
    let bedTotal = 0;
    for (const g of bedGroups) {
      beds[g.status] = g._count._all;
      bedTotal += g._count._all;
    }
    // Beds under maintenance are not usable, so they stay out of the rate
    const usable = beds.AVAILABLE + beds.OCCUPIED;
    const occupancyRate =
      usable === 0 ? 0 : Math.round((beds.OCCUPIED / usable) * 100);

    // Prisma cannot compare two columns, so filter in memory
    const lowStock = medicines.filter((m) => m.quantity <= m.reorderAt);

    return {
      generatedAt: now.toISOString(),
      patients: { total: patientsTotal, newLast30Days: patientsNew },
      appointments: {
        today: { ...today, total: todayTotal },
        upcoming7Days: apptUpcoming,
      },
      laboratory: { pending: labPending, urgentPending: labUrgentPending },
      pharmacy: { pendingPrescriptions: rxPending },
      inventory: { lowStock },
      beds: { ...beds, total: bedTotal, occupancyRate },
      admissions: { active: activeAdmissions },
      billing: {
        pendingInvoices,
        outstandingAmount:
          (pendingSums._sum.total ?? 0) - (pendingSums._sum.paidAmount ?? 0),
        collectedLast30Days: collected._sum.amount ?? 0,
      },
    };
  }
}
