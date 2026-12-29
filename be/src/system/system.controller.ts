import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { formatZodIssues } from '../common/zod-issues';
import { loadEnv } from '../config/env';
import { WorkerPreparationSchema, WorkerStartNotifier } from '../jobs/worker-start.notifier';
import { shareEnabled } from '../shares/share-enabled';
import { CapabilitiesService } from './capabilities.service';

@ApiTags('system')
@Controller('system')
export class SystemController {
  constructor(
    private readonly caps: CapabilitiesService,
    private readonly workerStart: WorkerStartNotifier,
  ) {}

  @Get('capabilities')
  @ApiOperation({ summary: '머신 스펙 (워커 실측 우선) + 추천 프리셋' })
  capabilities() {
    return this.caps.get();
  }

  // API에는 인증이 없다. 공유·연동과 같은 조건(loopback 바인드이면서 데모가 아님)에서만 열어 네트워크의 누구나
  // worker에 모델을 올리게 하지 못하게 한다. 그 밖에서는 라우트가 없는 것처럼 404다.
  @Post('worker-preparation')
  @HttpCode(204)
  @ApiOperation({ summary: '곧 올 녹음·업로드에 대비해 worker를 깨우는 힌트 (저장하지 않음)' })
  async prepareWorker(@Body() body: unknown): Promise<void> {
    if (!shareEnabled(loadEnv())) throw new NotFoundException();
    const parsed = WorkerPreparationSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(formatZodIssues(parsed.error));
    await this.workerStart.prepare(parsed.data);
  }
}
