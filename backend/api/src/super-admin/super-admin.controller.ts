import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Put,
} from '@nestjs/common';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AuthUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { UpsertSubscriptionDto } from './dto/upsert-subscription.dto';
import { SuperAdminService } from './super-admin.service';

// Every route here is platform-staff only
@Roles('SUPER_ADMIN')
@Controller('super-admin')
export class SuperAdminController {
  constructor(private readonly superAdmin: SuperAdminService) {}

  @Get('overview')
  overview() {
    return this.superAdmin.overview();
  }

  @Get('hospitals')
  hospitals() {
    return this.superAdmin.listHospitals();
  }

  @Patch('hospitals/:id/suspend')
  suspend(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.superAdmin.setHospitalStatus(user.userId, id, 'SUSPENDED');
  }

  @Patch('hospitals/:id/activate')
  activate(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.superAdmin.setHospitalStatus(user.userId, id, 'ACTIVE');
  }

  @Get('subscriptions')
  subscriptions() {
    return this.superAdmin.listSubscriptions();
  }

  @Put('hospitals/:id/subscription')
  upsertSubscription(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpsertSubscriptionDto,
  ) {
    return this.superAdmin.upsertSubscription(user.userId, id, dto);
  }
}
