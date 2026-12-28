"""렌즈와 요약의 로컬 채팅 요청. 타임아웃은 생성 전체가 아닌 서버 무응답에 건다."""

import json
import logging
from collections.abc import Callable
from dataclasses import dataclass, field

import httpx

from .errors import LLM_INVALID_RESPONSE, LLM_REQUEST_FAILED, ErrorKind, WorkerError
from .llm_windows import Prompt

log = logging.getLogger("damwha_worker")
type LoopCheck = Callable[[str], bool]


class GenerationStalled(WorkerError):
    """온도를 바꿔도 반복하거나 출력 예산을 다 썼다. 같은 입력으로는 재시도하지 않는다."""


def strip_code_fence(content: str) -> str:
    """Models wrap JSON despite response_format."""
    text = content.strip()
    if not text.startswith("```"):
        return text
    body = text[3:].removesuffix("```")
    head, sep, rest = body.partition("\n")
    return rest if sep and not head.strip().startswith("{") else body


def _read_reply(response: httpx.Response, repeats: LoopCheck | None) -> tuple[str, str]:
    # 스트림을 지원하지 않는 외부 서버는 일반 JSON으로 응답할 수 있다.
    if response.headers.get("content-type", "").startswith("application/json"):
        _ = response.read()
        choice = response.json()["choices"][0]
        return choice["message"]["content"], choice.get("finish_reason") or "stop"

    parts: list[str] = []
    finish_reason = None
    for line in response.iter_lines():
        if not line.startswith("data:"):  # prefill keepalive 또는 빈 줄
            continue
        data = line.removeprefix("data:").strip()
        if data == "[DONE]":
            break
        choice = json.loads(data)["choices"][0]
        delta = choice["delta"].get("content") or ""
        parts.append(delta)
        if repeats and "}" in delta and repeats("".join(parts)):
            return "", "repetition"
        finish_reason = choice.get("finish_reason") or finish_reason
    if finish_reason is None:
        # 연결 종료만으로는 생성 도중 죽은 서버와 성공을 구분할 수 없다.
        raise WorkerError(
            LLM_REQUEST_FAILED, "stream ended without a finish_reason", ErrorKind.TRANSIENT
        )
    return "".join(parts), finish_reason


@dataclass(frozen=True, slots=True)
class ChatClient:
    base_url: str
    api_key: str | None = field(repr=False)
    timeout_seconds: float
    max_tokens: int = 8192

    def complete(self, prompt: Prompt, user: str, *, repeats: LoopCheck | None = None) -> str:
        payload = {
            "model": prompt.model,
            "messages": [
                {"role": "system", "content": prompt.system},
                {"role": "user", "content": user},
            ],
            "response_format": {"type": "json_object"},
            # 서버마다 읽는 키가 다르다. mlx_lm.server는 chat_template_kwargs만 본다.
            "reasoning_effort": "none",
            "chat_template_kwargs": {"enable_thinking": False},
            "max_tokens": prompt.max_tokens,
            "stream": True,
        }
        headers = {"Authorization": f"Bearer {self.api_key}"} if self.api_key else {}
        url = f"{self.base_url.rstrip('/')}/chat/completions"
        try:
            with httpx.Client(timeout=self.timeout_seconds) as client:
                # 같은 greedy 요청은 같은 루프로 돌아간다. 재질의만 온도를 올린다.
                for attempt in (payload, {**payload, "temperature": 0.3}):
                    with client.stream("POST", url, headers=headers, json=attempt) as response:
                        if response.status_code >= 400:
                            _ = response.read()
                            status = response.status_code
                            retryable = status in {408, 429} or status >= 500
                            raise WorkerError(
                                LLM_REQUEST_FAILED,
                                response.text,
                                ErrorKind.TRANSIENT if retryable else ErrorKind.PERMANENT,
                            )
                        content, reason = _read_reply(response, repeats)
                    if reason not in {"length", "repetition"}:
                        return content
                    if "temperature" not in attempt:
                        log.warning("LLM %s — retrying this window once at temperature=0.3", reason)
        except httpx.TimeoutException as exc:
            # 같은 입력으로 prefill부터 다시 시작해도 같은 자리에서 시간 초과된다.
            raise WorkerError(LLM_REQUEST_FAILED, str(exc), ErrorKind.PERMANENT) from exc
        except httpx.RequestError as exc:
            raise WorkerError(LLM_REQUEST_FAILED, str(exc), ErrorKind.TRANSIENT) from exc
        except (IndexError, KeyError, TypeError, json.JSONDecodeError) as exc:
            raise WorkerError(LLM_INVALID_RESPONSE, str(exc), ErrorKind.PERMANENT) from exc
        raise GenerationStalled(
            LLM_INVALID_RESPONSE,
            f"response hit the {prompt.max_tokens}-token max_tokens budget before the JSON closed"
            if reason == "length"
            else "모델이 같은 항목을 반복해서 추출을 마치지 못했어요.",
            ErrorKind.PERMANENT,
        )
