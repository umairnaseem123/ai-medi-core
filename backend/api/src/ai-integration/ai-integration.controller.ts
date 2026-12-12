import { Controller, Get } from '@nestjs/common';
import { Roles } from '../common/decorators/roles.decorator';
import { AiClientService } from './ai-client.service';

@Controller('ai')
export class AiIntegrationController {
  constructor(private readonly ai: AiClientService) {}

  @Roles('HOSPITAL_ADMIN', 'SUPER_ADMIN')
  @Get('status')
  status() {
    return this.ai.status();
  }
}
