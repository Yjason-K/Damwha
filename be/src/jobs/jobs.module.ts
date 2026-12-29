import { Global, Module } from '@nestjs/common';
import { JobsRepository } from './jobs.repository';
import { ReaperService } from './reaper.service';
import { WorkerStartNotifier } from './worker-start.notifier';

@Global()
@Module({ providers: [JobsRepository, ReaperService, WorkerStartNotifier], exports: [JobsRepository, WorkerStartNotifier] })
export class JobsModule {}
