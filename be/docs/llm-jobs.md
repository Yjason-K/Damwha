# LLM jobs (`extract_lenses`, `summarize_meeting`) — rules and rationale

Moved out of `be/CLAUDE.md` (2026-10-21); `be/CLAUDE.md` keeps the rules and points here for the measurements behind them. **Living doc** — keep it current. Paths are relative to `be/`.

**Lens extraction is a third job type.** `extract_lenses` (`pipeline/extract_lenses.py`) reads the meeting's `status='ok'` utterances at the payload's `processing_version`, calls a **local OpenAI-compatible LLM** (`lens_client.py`; `lens_llm_base_url` defaults to `http://127.0.0.1:8000/v1`, model `mlx-community/Qwen3.5-4B-8bit`), and only persists candidates that pass pydantic validation. Failure marks the run/job — the meeting stays `done`. The LLM endpoint is loopback-local like the embed service, so the no-external-network premise holds. The client is **runtime-agnostic — there is no Ollama dependency**; the local runtime is `mlx_lm.server`, which serves an HF repo directly and validates the request's `model` field as a repo id with no way to alias it — which is why the summary catalog holds repo ids rather than Ollama tags (setup + five gotchas in `worker/SMOKE.md`). Because `response_format` is advisory for local runtimes, the LLM-response contract must tolerate an omitted nullable field — `LensCandidate.assignee_speaker_id`/`due_at` default to `None`; `extra="forbid"` still rejects invented fields. That contract is **worker-only** (no TS counterpart), unlike the job payload.
**The prompt is a `Speakers:` roster (`<speaker_id> <name>`, one line per
speaker) followed by `<index> <speaker name>: <text>` lines**, not the
DB rows —
`json.dumps` of the raw rows put `speaker_id`/`start_ms`/`end_ms` on every
utterance, none of which a lens item can use (there is no time field, and
`due_at` is a calendar date from the speech, not an offset into the
recording). The roster exists because `assignee_speaker_id` must match the
`SpeakerId` pattern (`spk_...`): the first cut dropped per-utterance
`speaker_id` entirely, and a meeting with named speakers (mtg_21, job_131)
came back with every assignee NULL — the model had no `spk_` token anywhere
in its context to cite. Listing each id once (2–12 lines) restores that
without re-paying the per-utterance cost. Before the trim the raw-row format
made mtg_10 (778 utterances) a 119,563-character prompt and
mtg_3 (997) a 236,484-character one; both died on the LLM timeout, and every
run over ~250 utterances failed. The line format is 39,238 and 133,215
characters. Like `summary_client`, transcript lines cite utterances by
**1-based index**, and `lens_client` maps the reply's `primary_index`/
`supporting_indexes` back to real ids before returning `LensCandidate`s (the
LLM-side shape is a private `_LlmLensItem`; the persist-side contract is
unchanged). Real ids in the prompt were tried first and failed measurably:
the model interpolated between `utt_2657`/`utt_2659` and cited `utt_2658` —
a `transcribe_failed` row excluded from the prompt — so mtg_1's whole
extraction died as `invalid_lens_candidate`, permanently, since
`temperature=0` replays the same reply. Consecutive integers land on a real
utterance even when interpolated. An out-of-range `primary_index` drops only
that item (logged); out-of-range `supporting_indexes` are removed and the item
kept. Indexes are never clamped here — a primary is a claim that *this*
utterance is the evidence, and clamping would pin it to an unrelated one. The
same item-level rule covers two more fields (issue 171): an unknown `kind`
(a model emitted `{"kind": "none"}` for "nothing found") drops only that item,
and an `assignee_speaker_id` that is not in the prompt's Speakers roster —
malformed (`spk_098`, invented from the name `Speaker_098`) or well-formed but
absent (`spk_98`) — becomes `None` and the item is kept. The roster check
happens in the client because persist's membership check
(`db/lenses.py`) would otherwise fail the whole run; that check stays as a
safety net.

**Long meetings (#176, #172).** `llm_windows.Prompt` checks both messages before
the first generation. The local operating budget is 24,576 tokens including
`max_tokens` and 256 for the chat template, not the model's advertised maximum.
The catalog tokenizer is read from cache only; UTF-8 bytes are a conservative
upper bound before download or without the model extra. Oversize prompts are
bisected at utterance boundaries. A single turn that cannot fit fails permanently
with `llm_context_exceeded`. No turn is silently truncated.

Each window starts at index 1 and maps back to the original ids **before** merging.
Lens windows include up to two preceding turns when they fit; the first window
to return a `(kind, primary utterance)` wins across windows. Different tasks in
the same reply can still cite the same utterance. Identical tasks (including
assignee and due date) within a reply pool supporting evidence. Summary windows are disjoint:
concatenate segments, keep topics in first-seen order and elect up to three tags
by window count, breaking ties by first mention. A job uses one server and one
guarded final write, never a write per window.

**Conversation summary is a fourth job type.** `summarize_meeting`
(`pipeline/summarize_meeting.py`) reads the same `status='ok'` utterances as
`extract_lenses` and calls the same local LLM through `summary_client.py`,
but writes a single `meeting_summary` row (topics + segments as jsonb). The
summary model comes from two different places depending on who triggers the
job: the worker's auto-enqueue uses the payload's `models.summary_model`
(falling back to the worker's own env default when absent — v1/v2
payloads; skipped entirely when `followups.summary` is false, which is what
upload's `defer_summary=true` sets), while the API's manual regeneration
(`POST /meetings/:id/summary/generate`) uses the global processing
setting's `summary_model` unless the request body overrides it, and
returns `409` if a different model is already in flight for that meeting.
The two jobs are queued together in the `persist` transaction — summary
first, then the index job, then lenses, because the summary is what the user
is waiting for — and are otherwise **independent**: a summary failure leaves
lens items untouched and vice versa. A meeting with no usable utterance
finishes either job without starting the LLM server. **The LLM supplies only boundary indexes (the client maps them to `utterance_id`s); `start_ms`/`end_ms`
are derived from the DB rows** (`_resolve_segments`), so a model cannot
invent timestamps. **The prompt carries only `<index> <speaker>: <text>`
lines** — not the DB rows. Sending each utterance as a JSON object with
`speaker_id`/`start_ms`/`end_ms` made the transcript 19% of its own prompt:
mtg_22 (624 utterances, 16.5k characters of speech) serialized to 88k
characters / 45.4k tokens, of which the model could use none of the
timestamps (the system prompt forbids emitting them and `_resolve_segments`
derives the real ones from the DB) and none of the ids (replaced by 1-based
indexes). `mlx_lm.server` prefill is dominated by prompt length, not
parameter count, so that cost ~285s before a single token was generated and
the run died on the 900s client timeout mid-generation — dropping to 4B did
not move it. The line format is 13.5k tokens for the same meeting.
Utterance-internal newlines are folded so one utterance stays one line;
a nameless speaker falls back to `speaker_id` rather than dropping the turn's
attribution. Boundaries are normalized, not rejected: `summary_client`
clamps out-of-range indexes into `1..N`, and `_resolve_segments` swaps
reversed boundaries, sorts segments, and trims or merges overlaps without
dropping a bullet. The one PERMANENT reject left is a boundary outside the
meeting, which the index mapping makes unreachable in practice. The summary is **read-only** — there is
no per-item edit path, no `source` column, and no merge; regeneration
replaces the row wholesale. `summary_client.py` sends an explicit
`max_tokens` (`lens_llm_max_tokens`, default 8192) because the server default
(512 on `mlx_lm.server`) truncates a long meeting's JSON mid-object; a
`finish_reason='length'` reply is re-asked once with `temperature=0.3`, and a
second one fails PERMANENT naming the budget rather than surfacing as
unparseable JSON. The client does not look for repetition — every `length`
reply is re-asked. The observed cause was a repetition loop, not a long
answer (#277): on a 358-utterance meeting the 4B model cycled the same seven
bullets until 8192 tokens were gone, where a normal summary of that length
takes about 2k. The prompt therefore caps bullets at 5 per segment. "At most
5" alone was read as a quota and padded with duplicates, and a cap of 8 did
not hold; asking for fewer when little was said and a new segment when there
is more did. **The summary reply is streamed**, so `lens_llm_timeout_seconds`
bounds how long the server may stay silent, not the whole generation; the
length of a run is bounded by `max_tokens`. Unstreamed, the 300s default
covered the whole reply, which a slow Mac cannot meet (#283): on an M2 16GB
the 4B model generates ~13 tokens/s, so a normal 3,671-token summary of a
357-utterance meeting took 341s, and a loop needs over 10 minutes to reach
8192 tokens and trigger the re-ask. Lowering `max_tokens` to fit 300s
(~3,000 tokens) would have truncated that normal summary. A stream that ends
without a `finish_reason` means the server died mid-reply and is TRANSIENT.
Lens replies now use the same stream (`llm_chat.py`). Three consecutive complete
items with identical kind, primary index, text, assignee and due date stop the
stream early. Repetition or `length` re-asks only that window once at temperature
0.3. If both attempts stall, **lenses only** can bisect the failed window once
more, provided it contains at least two turns. These subwindows have the same
two-attempt limit, never recurse and never expand via overlap to the original
failed input. Neither a truncated prefix nor a failed window is treated as an
empty extraction: that could archive unmatched AI items on re-extraction.

**The worker, not the model, computes weekday deadlines** (#316). The prompt
gives the meeting date and used to leave "Wednesday" → `2026-12-30` to the
model, which often got it wrong at every catalog size. The model now also
copies the spoken date into `due_text`, and `due_phrase.resolve_due` computes
weekdays, "내일"/"tomorrow" and "모레"/"the day after tomorrow" in Korean and
English. For a month and day said without a year ("2월 3일", "January 20th") it
keeps the model's month and day and sets only the year (#325). Any other phrase
(today, "in a week", a date with a year, other languages) keeps the model's
`due_at`. Reading rules:

- Weeks start on Monday. "다음 주 월요일" and "next Monday" are in the next calendar week.
- A bare weekday is its first occurrence after the meeting day; said on that same
  weekday it means a week later ("이번 주 금요일"/"this Friday" means that day).
- "before Thursday" is stored as Thursday.
- A weekday that names no single date is null: "매주 월요일", "last Friday",
  "다음 달 첫째 주 월요일", two weekdays, or an "이번 주" day that has passed.
- A month and day without a year is its first occurrence on or after the meeting
  date. The model's date stands when the phrase names a year ("내년", "2028년")
  or points back ("지난 2월 3일", "last February 3rd").

Measured 2026-12-28 on an M4 Pro through the real `LensClient`: five meeting
dates × 20 one-line commitments (*list*), and × 12 commitments inside
small talk (*dialogue*). The wording was tuned on *list* and the position of
`due_text` on both, always with 4B. Correct / extracted:

| Model | list before | list after | dialogue before | dialogue after |
| --- | --- | --- | --- | --- |
| Qwen3.5-4B-8bit | 56/100 | 100/100 | 20/54 | 51/54 |
| Qwen3.5-9B-8bit | 62/100 | 100/100 | 34/60 | 58/60 |
| Qwen3.5-27B-8bit | 74/100 | 100/100 | 43/60 | 60/60 |

4B extracts 54 of the 60 dialogue items both before and after. Two of the wrong
dates on 4B and 9B were "2월 3일" and "January 20th" said in September, which got
the current year; with the year rule (#325, checked 2026-12-31) both models give 2027.
The third 4B error is a decision left without a date.

Known gap: `resolve_due` sees only `due_text`. For "2월 3일에 나갔던 공지문은 제가
다시 고쳐서 올리겠습니다" 4B copies just "2월 3일" as the deadline, so a past date
marked only by tense becomes next year's.

What did not work on 4B (list): adding the weekday to the meeting date (58/100),
adding a two-week date/weekday table (78/100, and it broke "tomorrow" and
"1월 20일"). **Keep `due_text` last in the prompt's field list**: placed before
`due_at`, 4B stopped extracting decisions that set a date ("데모는 다다음 주
수요일에 하는 걸로 정합시다" 4/5 → 0/5).

**Neither LLM client retries other failures, and an LLM timeout is PERMANENT.** Both used to
requeue on `httpx.TimeoutException`, and `summary_client` additionally re-asked
once with the validation error fed back. Both are gone: the prompt, the model,
and `temperature=0` are all unchanged between attempts, so the reply is the
same bytes and the timeout lands at the same point — and because the LLM server
is job-owned it is torn down between attempts, so a retry re-pays the full
prefill with a cold prompt cache. mtg_22 spent 45 minutes failing the same
15-minute way three times before reporting `llm_request_failed`. A
`httpx.RequestError` (connection refused, server still coming up) stays
TRANSIENT — that one really can differ on the next attempt. Removing the
feedback loop also removed `summarize`'s `validate` callback, which existed
only to route domain checks into it; `pipeline/summarize_meeting.py` still
calls `_resolve_segments` on the response exactly as before.
