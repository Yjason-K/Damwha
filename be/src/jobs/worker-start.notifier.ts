import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { DatabaseService } from '../database/database.service';

/** worker supervisor가 LISTEN하는 채널. payload는 'job' 또는 '<action>:<token>'이다 (#327). */
const WORKER_START_CHANNEL = 'damwha_start';

export const WorkerPreparationSchema = z.object({
  action: z.enum(['live', 'upload', 'cancel']),
  token: z.string().uuid(),
}).strict();
export type WorkerPreparation = z.infer<typeof WorkerPreparationSchema>;

/**
 * worker를 폴링 주기보다 먼저 깨우는 신호. 계약은 여전히 job 행이다 — 신호를 잃어도 worker의 폴링이 job을 집는다.
 */
@Injectable()
export class WorkerStartNotifier {
  private readonly logger = new Logger(WorkerStartNotifier.name);
  constructor(private readonly db: DatabaseService) {}

  /**
   * job을 커밋한 **뒤에** 부른다. 기다리지 않는다 — 이미 커밋된 요청이 신호 때문에 실패하거나(DB 끊김)
   * 늦어지면(풀 고갈) 안 된다.
   */
  jobCommitted(): void {
    this.notify('job').catch((e: unknown) => {
      this.logger.warn(`worker start notification failed: ${e instanceof Error ? e.message : String(e)}`);
    });
  }

  /** 곧 녹음·업로드가 올 것 같다는(또는 취소됐다는) 힌트. 아무것도 저장하지 않는다. */
  async prepare({ action, token }: WorkerPreparation): Promise<void> {
    await this.notify(`${action}:${token}`);
  }

  private async notify(payload: string): Promise<void> {
    await this.db.query('SELECT pg_notify($1, $2)', [WORKER_START_CHANNEL, payload]);
  }
}
