from datetime import date

import pytest

from damwha_worker.due_phrase import resolve_due

FRIDAY = date(2026, 12, 25)
MONDAY = date(2026, 12, 28)
MODEL_DUE = date(2026, 12, 27)


@pytest.mark.parametrize(
    ("meeting_date", "phrase", "expected"),
    [
        (FRIDAY, "수요일까지", date(2026, 12, 30)),
        (FRIDAY, "금요일까지", date(2027, 1, 1)),
        (FRIDAY, "이번 주 금요일까지", FRIDAY),
        (FRIDAY, "이번 주 일요일", date(2026, 12, 27)),
        (FRIDAY, "다음 주 월요일", MONDAY),
        (FRIDAY, "다음주 월요일 오전 10시", MONDAY),
        (FRIDAY, "다다음 주 화요일", date(2027, 1, 5)),
        (FRIDAY, "수요일까지 확인해 주세요", date(2026, 12, 30)),
        (FRIDAY, "before Thursday", date(2026, 12, 31)),
        (FRIDAY, "by next Tuesday", date(2026, 12, 29)),
        (FRIDAY, "Monday next week", MONDAY),
        (FRIDAY, "Tuesday the week after next", date(2027, 1, 5)),
        (FRIDAY, "this Monday", MONDAY),
        (MONDAY, "금요일까지", date(2027, 1, 1)),
        (MONDAY, "다음 주 월요일", date(2027, 1, 4)),
        (MONDAY, "by next Tuesday", date(2027, 1, 5)),
        (FRIDAY, "내일 오전에", date(2026, 12, 26)),
        (FRIDAY, "tomorrow morning", date(2026, 12, 26)),
        (FRIDAY, "모레까지", date(2026, 12, 27)),
        (FRIDAY, "the day after tomorrow", date(2026, 12, 27)),
    ],
)
def test_resolves_weekdays_against_the_meeting_date(meeting_date, phrase, expected):
    assert resolve_due(phrase, date(2020, 1, 1), meeting_date) == expected


@pytest.mark.parametrize(
    "phrase",
    [
        "이번 주 월요일",  # 금요일 회의에서는 이미 지났다
        "지난주 금요일",
        "매주 월요일",
        "다음 달 첫째 주 월요일",
        "2주 뒤 금요일",
        "화요일이나 수요일",
        "every Monday",
        "last Friday",
        "the first Monday of next month",
        "a week from Friday",
    ],
)
def test_leaves_a_weekday_it_cannot_resolve_empty(phrase):
    assert resolve_due(phrase, MODEL_DUE, FRIDAY) is None


def test_leaves_a_weekday_empty_without_a_meeting_date():
    assert resolve_due("수요일까지", MODEL_DUE, None) is None


@pytest.mark.parametrize(
    "phrase",
    [
        None,
        "오늘 안으로",
        "내일부터 사흘",
        "a week from tomorrow",
        "다음 달 십오일",
        "1월 8일 금요일",
        "십오일 금요일",
        "Friday, January 8",
    ],
)
def test_keeps_the_model_date_for_everything_else(phrase):
    assert resolve_due(phrase, MODEL_DUE, FRIDAY) == MODEL_DUE
