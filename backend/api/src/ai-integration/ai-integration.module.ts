import { Module } from '@nestjs/common';
import { AiClientService } from './ai-client.service';
import { AiIntegrationController } from './ai-integration.controller';

@Module({
  controllers: [AiIntegrationController],
  providers: [AiClientService],
  // Feature modules import AiIntegrationModule and use AiClientService
  exports: [AiClientService],
})
export class AiIntegrationModule {}
