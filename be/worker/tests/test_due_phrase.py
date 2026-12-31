from datetime import date

import pytest

from damwha_worker.due_phrase import resolve_due

FRIDAY = date(2026, 12, 25)
MONDAY = date(2026, 12, 28)
MODEL_DUE = date(2026, 12, 27)
SEPTEMBER = date(2026, 9, 15)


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
    ("phrase", "model_due", "expected"),
    [
        ("2월 3일까지", date(2026, 2, 3), date(2027, 2, 3)),
        ("2 월 3 일까지", date(2026, 2, 3), date(2027, 2, 3)),
        ("by January 20th", date(2026, 1, 20), date(2027, 1, 20)),
        ("the 20th of January", date(2026, 1, 20), date(2027, 1, 20)),
        ("이월 삼일까지", date(2026, 2, 3), date(2027, 2, 3)),
        ("2월 3일 수요일", date(2026, 2, 3), date(2027, 2, 3)),
        ("2월 3일까지", date(2027, 2, 3), date(2027, 2, 3)),
        ("10월 3일까지", date(2026, 10, 3), date(2026, 10, 3)),
        ("10월 3일까지", date(2027, 10, 3), date(2026, 10, 3)),
        ("9월 15일까지", SEPTEMBER, SEPTEMBER),
        ("가져올 2월 3일 자료", date(2026, 2, 3), date(2027, 2, 3)),
        ("2월 29일까지", date(2024, 2, 29), date(2028, 2, 29)),
        ("2월 29일까지", date(2028, 2, 29), date(2028, 2, 29)),
    ],
)
def test_a_date_without_a_year_is_its_first_occurrence_from_the_meeting(
    phrase, model_due, expected
):
    assert resolve_due(phrase, model_due, SEPTEMBER) == expected


@pytest.mark.parametrize(
    ("phrase", "model_due"),
    [
        ("지난 2월 3일", date(2026, 2, 3)),
        ("last February 3rd", date(2026, 2, 3)),
        ("2월 3일 당시", date(2026, 2, 3)),
        ("올해 2월 3일", date(2026, 2, 3)),
        ("올 2월 3일", date(2026, 2, 3)),
        ("올 2 월 3 일", date(2026, 2, 3)),
        ("올 이월 삼일", date(2026, 2, 3)),
        ("2026년 2월 3일", date(2026, 2, 3)),
        ("February 3, 2026", date(2026, 2, 3)),
        ("2028년 2월 3일", date(2028, 2, 3)),
        ("내후년 2월 3일", date(2028, 2, 3)),
        ("3일까지", date(2026, 9, 3)),  # 월이 없으면 내년이 아니라 다음 달일 수 있다
        ("2월 3일까지", None),
    ],
)
def test_keeps_the_model_year_when_the_phrase_fixes_it(phrase, model_due):
    assert resolve_due(phrase, model_due, SEPTEMBER) == model_due


def test_keeps_the_model_year_without_a_meeting_date():
    assert resolve_due("2월 3일까지", date(2026, 2, 3), None) == date(2026, 2, 3)


@pytest.mark.parametrize(
    "phrase",
    [
        None,
        "오늘 안으로",
        "내일부터 사흘",
        "a week from tomorrow",
        "다음 달 십오일",
        "십오일 금요일",
    ],
)
def test_keeps_the_model_date_for_everything_else(phrase):
    assert resolve_due(phrase, MODEL_DUE, FRIDAY) == MODEL_DUE
