import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { MessagingModule } from '../messaging/messaging.module'
import { CommunityController } from './community.controller'
import { CommunityService } from './community.service'

@Module({
  imports: [AuthModule, MessagingModule],
  controllers: [CommunityController],
  providers: [CommunityService]
})
export class CommunityModule {}
