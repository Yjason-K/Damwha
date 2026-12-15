import * as fs from "fs";
import * as path from "path";
import { LOG_GENERATIONS, LOG_MAX_BYTES, realIo, rotate, stripAnsi, type RotateIo } from "../diagnostics/logs";

const TAIL_LIMIT = 8_000;

export interface SinkOptions {
  maxBytes?: number;
  generations?: number;
  io?: RotateIo;
}

/**
 * 자식의 stdout·stderr 싱크. 로그 파일에 쓰고, 판정과 화면에 쓸 꼬리를 스트림별로 쌓는다.
 *
 * 파일 쓰기는 **동기**(O_APPEND fd + writeSync)다 (이슈 107 DCS-9). 앱은 몇 주씩 떠 있으므로 실행 중에 크기 상한에서
 * 돌려야 하는데, 비동기 WriteStream은 열림·버퍼 비우기가 뒤에 일어나 end() 직후의 rename이 순서를 깨거나 내용을
 * 잃을 수 있다. 동기 쓰기는 쓰기 → 닫기 → 이름 바꾸기 → 새로 열기가 그 자리에서 끝나고, 서비스 재시작 때 앞 sink가
 * 다 비우기를 기다릴 필요도 없다. 청크는 작고 로컬 디스크라 main 스레드를 붙잡는 시간은 무시할 만하다
 * (supervisor.log도 이미 appendFileSync다).
 */
export function makeSink(logFile?: string, opts: SinkOptions = {}) {
  const maxBytes = opts.maxBytes ?? LOG_MAX_BYTES;
  const generations = opts.generations ?? LOG_GENERATIONS;
  const io = opts.io ?? realIo;
  let tail = "";
  // stderr 꼬리와 합치면 평범한 stdout 로그가 lastMeaningfulLine 같은 "실패 원인" 판정을 오염시킨다.
  // ProcessHandle.stdoutTail(process/handle.ts)의 doc 코멘트에 이유가 있다.
  let stdoutTail = "";
  let closed = false;
  let fd: number | undefined;
  let written = 0;

  // 디스크가 차거나 권한이 없으면 로그만 끈다 — 로그를 못 쓰는 것은 앱이 죽을 이유가 아니다.
  const open = () => {
    if (logFile === undefined) return;
    try {
      fd = fs.openSync(logFile, "a");
      written = fs.fstatSync(fd).size;
    } catch {
      fd = undefined;
    }
  };
  const closeFd = () => {
    if (fd === undefined) return;
    try {
      fs.closeSync(fd);
    } catch {
      // 이미 닫혔다.
    }
    fd = undefined;
  };
  if (logFile !== undefined) {
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
    } catch {
      // open이 실패해 로그가 꺼진다.
    }
    open();
  }

  const writeFile = (text: string) => {
    if (fd === undefined || logFile === undefined) return;
    const bytes = Buffer.from(text);
    if (written > 0 && written + bytes.length > maxBytes) {
      closeFd();
      const rotated = rotate(logFile, generations, io);
      open();
      if (!rotated) written = 0;
    }
    if (fd === undefined) return;
    try {
      fs.writeSync(fd, bytes);
      written += bytes.length;
    } catch {
      closeFd();
    }
  };

  return {
    write(chunk: Buffer | string, isError: boolean) {
      const text = chunk.toString();
      // worker는 진행 바와 로그가 같은 stderr를 쓰고(console.install_logging),
      // NestJS Logger도 TTY가 아닌 stderr에 색상을 쓴다 — 그대로 두면 제어문자가 글자로 남는다.
      if (!closed) writeFile(stripAnsi(text));
      if (isError) tail = (tail + text).slice(-TAIL_LIMIT);
      else stdoutTail = (stdoutTail + text).slice(-TAIL_LIMIT);
    },
    tail: () => tail,
    stdoutTail: () => stdoutTail,
    // 'error'와 'exit' 양쪽에서 불린다.
    close() {
      if (closed) return;
      closed = true;
      closeFd();
    },
  };
}

/**
 * makeSink()가 쌓은 두 축적기를 ProcessHandle이 노출할 이름(stderrTail/stdoutTail)에
 * 연결한다. launchDev·launchPackaged가 이 매핑을 각자 return 객체에 복붙해 두면,
 * 복붙 한 번의 실수로 `stdoutTail: sink.stdoutTail`이 `sink.tail`로 뒤바뀌어도
 * 타입은 그대로 맞는다 — 실제로 그 사고가 한 번 났고 리뷰도, tsc도 못 잡았다.
 */
export function sinkTails(sink: { tail(): string; stdoutTail(): string }): {
  stderrTail(): string;
  stdoutTail(): string;
} {
  return { stderrTail: sink.tail, stdoutTail: sink.stdoutTail };
}
