import { useAutosaveNote } from "../api/notes";
import { NoteEditor } from "./note-editor";

/**
 * `key={meetingId}` 리마운트에도 대기 중인 입력이 안전한 것은 flush를 소유한
 * `useAutosaveNote`가 여기(부모)에 있어 리마운트되지 않기 때문이다.
 */
export function NotePane({ meetingId }: { meetingId: string }) {
  const { body, isLoading, isError, refetch, state, change, flush, retry } =
    useAutosaveNote(meetingId);

  return (
    <NoteEditor
      key={meetingId}
      body={body}
      onChange={change}
      isLoading={isLoading}
      isError={isError}
      saveState={state}
      onDone={flush}
      onRetrySave={retry}
      onReload={() => refetch()}
    />
  );
}
