import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AdminReadService } from './admin-read.service';
import { ReportsService } from '../reports/reports.service';
import { SettlementsService } from '../settlements/settlements.service';
import { AdminSettlementsController } from './admin-settlements.controller';
import { AdminController } from './admin.controller';
import { ApprovalsService } from './approvals.service';
import { CardCorrectionsService } from './card-corrections.service';

@Module({
  imports: [AuthModule],
  controllers: [AdminController, AdminSettlementsController],
  providers: [CardCorrectionsService, ApprovalsService, AdminReadService, SettlementsService, ReportsService],
})
export class AdminModule {}
