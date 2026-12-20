import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isUiLanguage, pickUiLanguage, type UiLanguage } from '@damwha/contracts';

/**
 * 사용자용 메시지의 언어는 앱 UI 언어를 따른다(spec §2.4). MCP 도구 이름·스키마와 commander가 직접 내는 도움말·
 * 알 수 없는 옵션 오류는 영어 고정이라 여기 오지 않는다.
 */
export type Lang = UiLanguage;

export const MESSAGES = {
  ko: {
    notRunning: '담화가 실행 중이 아닙니다. 담화를 실행하면 사용할 수 있습니다.',
    starting: '담화가 아직 준비 중입니다. 잠시 후 다시 시도하세요.',
    noMeSpeaker: '담화에서 본인 화자를 지정해야 합니다(화자 → 나로 표시)',
    alreadyDone: '이미 완료된 항목입니다.',
    completeConfirm: '이 항목을 완료로 표시할까요?\n항목: {text}\n회의: {title}\n담당: {assignee}\n기한: {due}',
    completeDeclined: '사용자가 거절해 완료 처리하지 않았습니다.',
    completeCancelled: '사용자가 확인 창을 닫아 완료 처리하지 않았습니다.',
    completeFailed: '확인을 받지 못해 완료 처리하지 않았습니다: {reason}',
    modelsNotReady: '모델이 아직 준비되지 않았습니다. 업로드는 진행하며, 처리는 모델이 준비된 뒤 시작됩니다.',
    waitInterrupted: '기다리기만 중단했습니다. 서버 처리는 계속됩니다.',
    invalidOption: '--{option} 값이 올바르지 않습니다. 허용 값: {allowed}',
    fileNotReadable: '파일을 읽을 수 없습니다: {path}',
    badResponse: '담화 API가 JSON이 아닌 응답을 돌려줬습니다.',
    requestFailed: '담화 API 요청에 실패했습니다: {reason}',
    uploaded: '업로드했습니다: {id}',
    stageFailed: '단계가 실패했습니다: {stages} (회의 {id})',
    untitledMeeting: '제목 없는 회의',
    noText: '(텍스트 없음)',
    notCount: "--{option} 값은 1에서 20 사이의 정수여야 합니다(받은 값: '{value}')",
    notInteger: "--{option} 값은 0 이상의 정수여야 합니다(받은 값: '{value}')",
    notDateTime: "--{option} 값이 ISO 8601 날짜·시각이 아닙니다(받은 값: '{value}')",
    speakersConflict: '--speakers는 --min-speakers·--max-speakers와 같이 쓸 수 없습니다.',
    speakersRange: '--min-speakers({min})는 --max-speakers({max})보다 클 수 없습니다.',
    openDoneConflict: '--open과 --done은 같이 쓸 수 없습니다.',
    notAudio: "오디오 파일이 아닙니다: '{name}'(지원 형식: {supported})",
    folderNotFound: "'{name}' 폴더가 없습니다.",
    folderAmbiguous: "'{name}' 폴더가 {count}개 있습니다. 폴더 id로 지정하세요({ids}).",
    pathNotAbsolute: "path는 절대 경로여야 합니다(받은 값: '{path}')",
  },
  en: {
    notRunning: 'Damwha is not running. Start Damwha to use this.',
    starting: 'Damwha is still starting up. Try again in a moment.',
    noMeSpeaker: 'Mark yourself as a speaker in Damwha first (Speakers → mark as Me).',
    alreadyDone: 'This item is already completed.',
    completeConfirm: 'Mark this item as completed?\nItem: {text}\nMeeting: {title}\nAssignee: {assignee}\nDue: {due}',
    completeDeclined: 'The user declined, so the item was not marked as completed.',
    completeCancelled: 'The user dismissed the confirmation dialog, so the item was not marked as completed.',
    completeFailed: 'Could not get confirmation, so the item was not marked as completed: {reason}',
    modelsNotReady: 'Models are not ready yet. The upload proceeds; processing starts once they are ready.',
    waitInterrupted: 'Stopped waiting only. Server-side processing continues.',
    invalidOption: 'Invalid value for --{option}. Allowed: {allowed}',
    fileNotReadable: 'Cannot read file: {path}',
    badResponse: 'The Damwha API returned a non-JSON response.',
    requestFailed: 'Request to the Damwha API failed: {reason}',
    uploaded: 'Uploaded: {id}',
    stageFailed: 'Stage failed: {stages} (meeting {id})',
    untitledMeeting: 'Untitled meeting',
    noText: '(no text)',
    notCount: "--{option} must be an integer from 1 to 20 (got '{value}')",
    notInteger: "--{option} must be a non-negative integer (got '{value}')",
    notDateTime: "--{option} is not an ISO 8601 date-time (got '{value}')",
    speakersConflict: '--speakers cannot be combined with --min-speakers or --max-speakers.',
    speakersRange: '--min-speakers ({min}) cannot be greater than --max-speakers ({max}).',
    openDoneConflict: '--open and --done cannot be combined.',
    notAudio: "Not an audio file: '{name}' (supported: {supported})",
    folderNotFound: "No folder named '{name}'.",
    folderAmbiguous: "{count} folders are named '{name}'. Use a folder id instead ({ids}).",
    pathNotAbsolute: "path must be absolute (got '{path}')",
  },
} as const;

export type MessageKey = keyof (typeof MESSAGES)['ko'];

export function msg(lang: Lang, key: MessageKey, params: Record<string, string | number> = {}): string {
  return MESSAGES[lang][key].replace(/\{(\w+)\}/g, (m, name: string) =>
    name in params ? String(params[name]) : m,
  );
}

/**
 * `<userData>/ui-language.json`(`{ "language": "ko" }`)이 원본이다. 없거나 깨졌으면 시스템 로캘에서 고른다.
 * 메시지 언어를 못 읽는다고 CLI가 죽을 이유는 없어 읽기는 던지지 않는다.
 */
export async function detectLang(userDataDir: string): Promise<Lang> {
  try {
    const parsed: unknown = JSON.parse(await readFile(join(userDataDir, 'ui-language.json'), 'utf8'));
    const lang = (parsed as { language?: unknown } | null)?.language;
    if (isUiLanguage(lang)) return lang;
  } catch {
    // 파일 없음·깨진 JSON은 로캘 폴백으로 간다.
  }
  return pickUiLanguage([Intl.DateTimeFormat().resolvedOptions().locale]);
}
