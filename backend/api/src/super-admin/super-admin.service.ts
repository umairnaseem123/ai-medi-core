import { Injectable, NotFoundException } from '@nestjs/common';
import { HospitalStatus, SubscriptionStatus } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { UpsertSubscriptionDto } from './dto/upsert-subscription.dto';

const HOSPITAL_SUMMARY = {
  id: true,
  name: true,
  code: true,
  status: true,
} as const;

/**
 * Platform-level operations. By design this exposes hospitals and counts
 * only, never patient or clinical records.
 */
@Injectable()
export class SuperAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async overview() {
    const [hospitalGroups, subscriptionGroups, staffTotal] = await Promise.all([
      this.prisma.hospital.groupBy({
        by: ['status'],
        _count: { _all: true },
      }),
      this.prisma.subscription.groupBy({
        by: ['status'],
        _count: { _all: true },
      }),
      this.prisma.user.count({ where: { hospitalId: { not: null } } }),
    ]);

    const hospitals: Record<HospitalStatus, number> = {
      ACTIVE: 0,
      SUSPENDED: 0,
    };
    let hospitalTotal = 0;
    for (const g of hospitalGroups) {
      hospitals[g.status] = g._count._all;
      hospitalTotal += g._count._all;
    }

    const subscriptions: Record<SubscriptionStatus, number> = {
      TRIALING: 0,
      ACTIVE: 0,
      PAST_DUE: 0,
      CANCELLED: 0,
    };
    let subscriptionTotal = 0;
    for (const g of subscriptionGroups) {
      subscriptions[g.status] = g._count._all;
      subscriptionTotal += g._count._all;
    }

    return {
      generatedAt: new Date().toISOString(),
      hospitals: { ...hospitals, total: hospitalTotal },
      subscriptions: {
        ...subscriptions,
        withoutSubscription: hospitalTotal - subscriptionTotal,
      },
      staffAccounts: staffTotal,
    };
  }

  listHospitals() {
    return this.prisma.hospital.findMany({
      select: {
        ...HOSPITAL_SUMMARY,
        createdAt: true,
        organization: { select: { id: true, name: true } },
        subscription: {
          select: { plan: true, status: true, currentPeriodEnd: true },
        },
        _count: { select: { users: true, patients: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
  }

  async setHospitalStatus(actorId: string, id: string, status: HospitalStatus) {
    const hospital = await this.prisma.hospital.findUnique({ where: { id } });
    if (!hospital) throw new NotFoundException('Hospital not found');

    const [updated] = await this.prisma.$transaction([
      this.prisma.hospital.update({
        where: { id },
        data: { status },
        select: HOSPITAL_SUMMARY,
      }),
      // Suspending also ends every session in that hospital. Access tokens
      // are rejected by the JWT strategy as soon as the status changes.
      ...(status === 'SUSPENDED'
        ? [
            this.prisma.refreshToken.updateMany({
              where: { user: { hospitalId: id }, revokedAt: null },
              data: { revokedAt: new Date() },
            }),
          ]
        : []),
    ]);

    await this.audit.log({
      hospitalId: id,
      userId: actorId,
      action: 'UPDATE',
      entity: 'Hospital',
      entityId: id,
    });
    return updated;
  }

  listSubscriptions() {
    return this.prisma.subscription.findMany({
      include: { hospital: { select: HOSPITAL_SUMMARY } },
      orderBy: { updatedAt: 'desc' },
      take: 500,
    });
  }

  async upsertSubscription(
    actorId: string,
    hospitalId: string,
    dto: UpsertSubscriptionDto,
  ) {
    const hospital = await this.prisma.hospital.findUnique({
      where: { id: hospitalId },
      select: { id: true },
    });
    if (!hospital) throw new NotFoundException('Hospital not found');

    const currentPeriodEnd = dto.currentPeriodEnd
      ? new Date(dto.currentPeriodEnd)
      : null;
    const subscription = await this.prisma.subscription.upsert({
      where: { hospitalId },
      update: { plan: dto.plan, status: dto.status, currentPeriodEnd },
      create: {
        hospitalId,
        plan: dto.plan,
        status: dto.status,
        currentPeriodEnd,
      },
    });

    await this.audit.log({
      hospitalId,
      userId: actorId,
      action: 'UPDATE',
      entity: 'Subscription',
      entityId: subscription.id,
    });
    return subscription;
  }
}
