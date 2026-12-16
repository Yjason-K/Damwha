import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { DatabaseModule } from './database/database.module';
import { StorageModule } from './storage/storage.module';
import { JobsModule } from './jobs/jobs.module';
import { MeetingsModule } from './meetings/meetings.module';
import { SpeakersModule } from './speakers/speakers.module';
import { SearchModule } from './search/search.module';
import { SettingsModule } from './settings/settings.module';
import { SystemModule } from './system/system.module';
import { ModelsModule } from './models/models.module';
import { LensesModule } from './lenses/lenses.module';
import { SummaryModule } from './summary/summary.module';
import { SavedUtterancesModule } from './saved-utterances/saved-utterances.module';
import { NotesModule } from './notes/notes.module';
import { LiveModule } from './live/live.module';
import { TagsModule } from './tags/tags.module';
import { FoldersModule } from './folders/folders.module';
import { SharesModule } from './shares/shares.module';
import { IntegrationsModule } from './integrations/integrations.module';
import { HealthController } from './health/health.controller';
import { HttpLoggingInterceptor } from './common/http-logging.interceptor';
import { DEMO_READ_ONLY, DemoReadOnlyGuard } from './common/demo-read-only.guard';
import { loadEnv } from './config/env';
import { DiskFullFilter } from './storage/disk-full.filter';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    DatabaseModule,
    StorageModule,
    JobsModule,
    MeetingsModule,
    SpeakersModule,
    SearchModule,
    SettingsModule,
    SystemModule,
    ModelsModule,
    LensesModule,
    SummaryModule,
    SavedUtterancesModule,
    NotesModule,
    LiveModule,
    TagsModule,
    FoldersModule,
    SharesModule,
    IntegrationsModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_INTERCEPTOR, useClass: HttpLoggingInterceptor },
    // 공개 데모 읽기 전용(설계 §3.6). DEMO_READ_ONLY 미설정이면 no-op.
    { provide: DEMO_READ_ONLY, useFactory: () => loadEnv().DEMO_READ_ONLY === 'true' },
    { provide: APP_GUARD, useClass: DemoReadOnlyGuard },
    // 업로드 중 ENOSPC를 507로 바꾼다(Electron Phase 6a 스펙 §8.2). 이 앱의 유일한
    { provide: APP_FILTER, useClass: DiskFullFilter },
  ],
})
export class AppModule {}
