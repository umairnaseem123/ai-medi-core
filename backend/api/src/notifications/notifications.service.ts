import { Injectable, NotFoundException } from '@nestjs/common';
import { NotificationType, Prisma, Role } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { ListNotificationsDto } from './dto/list-notifications.dto';

export interface NotifyInput {
  /** Specific recipients (must belong to the hospital) */
  userIds?: string[];
  /** Everyone in the hospital with one of these roles */
  roles?: string[];
  type?: NotificationType;
  title: string;
  message: string;
  entity?: string;
  entityId?: string;
}

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Internal API for other modules (lab, inventory, appointments...).
   * Creates one row per active recipient, so each person has their own
   * read state. Recipients are always looked up inside the given hospital,
   * so a notification can never reach another tenant.
   * Returns how many notifications were created.
   */
  async notify(hospitalId: string, input: NotifyInput): Promise<number> {
    const or: Prisma.UserWhereInput[] = [];
    if (input.userIds?.length) or.push({ id: { in: input.userIds } });
    if (input.roles?.length) or.push({ role: { in: input.roles as Role[] } });
    if (or.length === 0) return 0;

    const recipients = await this.prisma.user.findMany({
      where: { hospitalId, status: 'ACTIVE', OR: or },
      select: { id: true },
    });
    if (recipients.length === 0) return 0;

    const res = await this.prisma.notification.createMany({
      data: recipients.map((u) => ({
        hospitalId,
        userId: u.id,
        type: input.type ?? 'INFO',
        title: input.title,
        message: input.message,
        entity: input.entity,
        entityId: input.entityId,
      })),
    });
    return res.count;
  }

  list(userId: string, query: ListNotificationsDto) {
    return this.prisma.notification.findMany({
      where: {
        userId,
        ...(query.unread === 'true' ? { readAt: null } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: query.limit ?? 20,
    });
  }

  async unreadCount(userId: string) {
    const count = await this.prisma.notification.count({
      where: { userId, readAt: null },
    });
    return { count };
  }

  async markRead(userId: string, id: string) {
    const existing = await this.prisma.notification.findFirst({
      where: { id, userId },
    });
    if (!existing) throw new NotFoundException('Notification not found');
    if (existing.readAt) return existing;
    return this.prisma.notification.update({
      where: { id },
      data: { readAt: new Date() },
    });
  }

  async markAllRead(userId: string) {
    const res = await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
    return { updated: res.count };
  }
}
