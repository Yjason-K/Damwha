import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module';
import { SummaryRepository } from './summary.repository';
import { SummaryService } from './summary.service';

@Module({
  imports: [SettingsModule],
  providers: [SummaryRepository, SummaryService],
  exports: [SummaryService],
})
export class SummaryModule {}
