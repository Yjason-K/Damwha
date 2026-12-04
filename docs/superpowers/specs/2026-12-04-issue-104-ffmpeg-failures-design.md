# ffmpeg 실패의 원인별 분류·타임아웃·메시지 정리

- 작성일: 2026-12-04
- 선행 branch/commit: `dev` / `933a78cb1d3e98fabbbba0a5a58b119b3e1dc47f`
- 작업 브랜치: `fix/issue-104-ffmpeg-failures`
- 근거: GitHub 이슈 #104 WK-9. 같은 이슈의 WK-1·WK-10은 PR #166으로 끝났다.
  설계 리뷰는 Codex로 받았고, 필수 지적 넷(타임아웃 크기·성격, 파일 작업의 ENOSPC, 원본 없음의 경합, ffprobe 포함)을
  반영했다(§5).
- 대체 범위: `be/worker/damwha_worker/pipeline/ffmpeg.py`의 실패 처리. `job.error`에 새 코드 넷이 생긴다.

## 1. 문제

- normalize의 0이 아닌 종료가 전부 `corrupt_audio`였다. FLAC을 쓰다 디스크가 찬 경우, 원본이 없는 경우,
  오디오 트랙이 없는 영상도 같았다.
- ffmpeg 바이너리가 없으면 `FileNotFoundError` → 미분류 TRANSIENT → 약 13분 동안 다섯 번 재시도했다.
- 메시지가 stderr 바이트 전체의 `repr()`이었다.
- `subprocess.run`에 타임아웃이 없어, 멈춘 ffmpeg를 heartbeat가 살려 job을 영원히 쥐었다.

## 2. 목표

| 경우 | 코드 | 종류 |
|---|---|---|
| 원본 없음(시작 전 확인, 실행 중 사라짐) | `source_missing` | PERMANENT |
| 오디오 트랙 없음 | `no_audio_track` | PERMANENT |
| `No space left on device`, 주변 파일 작업의 `ENOSPC` | `DISK_FULL` | PERMANENT |
| ffmpeg·ffprobe 실행 불가(없음·권한) | `ffmpeg_missing` | PERMANENT |
| 시간 상한 초과(normalize 6시간, probe 5분) | `ffmpeg_timeout` | TRANSIENT |
| 그 밖의 normalize 실패 | `corrupt_audio` | PERMANENT |
| 그 밖의 probe 실패 | `probe_failed` | PERMANENT(그대로) |

메시지는 디코드한 stderr의 끝 3줄, 전체 500자 상한. 분류는 자르기 전 전체 stderr로 한다.

## 3. 설계

- runner 인터페이스를 `runner(cmd, timeout)`으로 바꾼다. 기본 runner는 `subprocess.run(..., timeout=)`이라 시간이
  넘으면 자식을 kill하고 거둔다. `_invoke`가 실행 실패(`FileNotFoundError`·`PermissionError`)와 타임아웃을 분류한다.
- 두 명령에 `-hide_banner -loglevel error`.
- 패턴은 ffmpeg 9.0.1(번들 `desktop/build/ffmpeg/bin/ffmpeg`와 Homebrew 둘 다)에서 실측했다. 다른 버전은 best-effort이고,
  못 알아보면 예전처럼 `corrupt_audio`다.
- 정리(`unlink`) 실패는 원래 오류를 덮지 않는다. 교체 실패 시 기존 결과 파일은 그대로다.

## 4. 범위 밖

- fe 전용 문구. 새 코드는 지금 일반 실패 문구("다시 업로드하거나 잠시 후 시도해 주세요")로 보인다. 후속에서 다룬다.
- 원본 길이에 비례하는 타임아웃(원본 probe가 하나 더 필요). 고정 상한을 넉넉히 둔다.

## 5. 설계 리뷰 대응 (Codex)

1. 1800초 고정·PERMANENT 타임아웃은 정상 긴 파일을 영구 실패시킬 수 있다 → 6시간, TRANSIENT.
2. ffmpeg 주변 파일 작업의 ENOSPC → `DISK_FULL`, 정리 실패가 원래 오류를 덮지 않게.
3. 원본 없음은 시작 전 확인 + 실행 중 사라짐(입력 열기 실패 뒤 재확인). `FileNotFoundError` 처리는 실행에만.
4. ffprobe에도 같은 처리, `probe_failed` 유지, 메시지 전체 상한, 잘못된 UTF-8·빈·긴 stderr 테스트.

## 6. 완료 기준

- C1. §2 표의 각 경우가 그 코드·종류로 끝난다(가짜 runner 테스트).
- C2. 실제 ffmpeg로 오디오 없는 영상 → `no_audio_track`, 손상 파일 → `corrupt_audio`.
- C3. 기본 runner가 멈춘 프로세스를 상한에서 kill한다.
- C4. 메시지는 repr이 아니고 500자 이하다.
- C5. 실패 시 임시 파일이 남지 않고 기존 결과가 보존된다.
- C6. worker 전체 테스트·ruff 통과.
