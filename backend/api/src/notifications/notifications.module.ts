import { Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

@Module({
  controllers: [NotificationsController],
  providers: [NotificationsService],
  // Other modules import NotificationsModule and call notify()
  exports: [NotificationsService],
})
export class NotificationsModule {}
