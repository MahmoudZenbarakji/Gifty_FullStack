import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AdminReadService } from './admin-read.service';
import { AdminController } from './admin.controller';
import { ApprovalsService } from './approvals.service';
import { CardCorrectionsService } from './card-corrections.service';

@Module({
  imports: [AuthModule],
  controllers: [AdminController],
  providers: [CardCorrectionsService, ApprovalsService, AdminReadService],
})
export class AdminModule {}
