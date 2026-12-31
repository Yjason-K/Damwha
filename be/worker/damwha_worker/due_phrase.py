"""모델이 발화에서 옮긴 기한 표현(due_text)의 요일을 날짜로 바꾼다.

이슈 316: 요일→날짜 계산을 모델에 맡기면 Qwen3.5-4B가 대부분 틀린다. 기준일에 요일을 붙이거나
날짜표를 줘도 남아서, 요일과 "내일"·"모레"는 여기서 계산한다. 연도 없이 말한 월·일은 모델이
기준일의 연도를 붙여 지난 날짜로 만들므로(이슈 325) 연도만 다시 정한다.
나머지는 모델의 due_at을 쓴다.
"""

import re
from datetime import date, timedelta

_KO_WEEKDAY = re.compile(r"([월화수목금토일])(?:요일|욜)")
_EN_WEEKDAY = re.compile(r"\b(mon|tues|wednes|thurs|fri|satur|sun)days?\b")
_WEEKDAYS = {name: i for i, name in enumerate("월화수목금토일")} | {
    name: i for i, name in enumerate(("mon", "tues", "wednes", "thurs", "fri", "satur", "sun"))
}

_EN_MONTH = (
    r"\b(?:january|february|march|april|may|june|july|august|september|october|november"
    r"|december)\b"
)
# 달력 날짜가 같이 있으면("1월 8일 금요일") 요일은 덧붙인 말이다.
_CALENDAR_DATE = re.compile(
    r"\d+\s*(?:월|일|st\b|nd\b|rd\b|th\b)|\d+[/.-]\d+|[일이삼사오육칠팔구십]+일"
    rf"|{_EN_MONTH}"
)
_MONTH_DAY = re.compile(
    r"(?:\d+|[일이삼사오유칠팔구시십]+)\s*월\s*(?:\d+|[일이삼사오육칠팔구십]+)\s*일"
    rf"|{_EN_MONTH}\s+(?:the\s+)?\d{{1,2}}(?:st|nd|rd|th)?\b"
    rf"|\b\d{{1,2}}(?:st|nd|rd|th)?\s+(?:of\s+)?{_EN_MONTH}"
)
# 연도를 말했거나("내년", "올 2월") 지난 날짜를 가리키면 연도를 다시 정하지 않는다.
_YEAR_OR_PAST = re.compile(
    r"년|올해|\b올\s*(?:\d+|[일이삼사오유칠팔구시십]+)\s*월|지난|저번|당시|\d{4}"
    r"|\b(?:year|last|past)\b"
)
# 앞에서부터 맞춰 본다 — "다다음 주"가 "다음 주"로 읽히면 안 된다.
_WEEKS = (
    (re.compile(r"다다음\s*주|다음\s*다음\s*주|\bweek after next\b"), 2),
    (re.compile(r"다음\s*주|차주|내주|\bnext week\b"), 1),
    (re.compile(r"이번\s*주|금주|\bthis week\b"), 0),
)
_NEXT = re.compile(r"다음|\bnext\b")
_THIS = re.compile(r"이번|\bthis\b")
# 주 단위로 셀 수 없는 말. 틀린 날짜보다 빈 기한이 낫다.
_UNRESOLVABLE = re.compile(
    r"달|매주|격주|마다|지난|저번|째|첫|마지막|주\s*(?:뒤|후|차)"
    r"|\b(?:every|each|last|first|second|third|fourth|months?|weeks?|fortnight)\b"
)
_DAYS = (
    (re.compile(r"모레|\bday after tomorrow\b"), 2),
    (re.compile(r"내일|\btomorrow\b"), 1),
)
# "내일부터 사흘", "a week from tomorrow" — 내일은 기준일이지 기한이 아니다.
_COUNTED_FROM = re.compile(r"부터|\b(?:from|days|weeks?)\b")


def resolve_due(
    due_text: str | None, model_due: date | None, meeting_date: date | None
) -> date | None:
    """요일은 계산한 날짜나 None, 연도 없는 월·일은 연도만 다시 정한 날짜, 나머지는 모델의 날짜."""
    phrase = (due_text or "").lower()
    names = _KO_WEEKDAY.findall(phrase) + _EN_WEEKDAY.findall(phrase)
    rest = _EN_WEEKDAY.sub(" ", _KO_WEEKDAY.sub(" ", phrase))
    if _CALENDAR_DATE.search(rest):
        if (
            model_due is None
            or meeting_date is None
            or not _MONTH_DAY.search(rest)
            or _YEAR_OR_PAST.search(rest)
        ):
            return model_due
        return _first_occurrence(model_due, meeting_date)
    if names:
        weekdays = {_WEEKDAYS[name] for name in names}
        if meeting_date is None or len(weekdays) > 1:
            return None
        return _weekday_date(weekdays.pop(), rest, meeting_date)
    if meeting_date is not None and not _COUNTED_FROM.search(phrase):
        for pattern, days in _DAYS:
            if pattern.search(phrase):
                return meeting_date + timedelta(days=days)
    return model_due


def _first_occurrence(due: date, meeting_date: date) -> date:
    """회의 당일이나 그 뒤로 처음 오는 같은 월·일."""
    year = meeting_date.year
    while True:
        try:
            candidate = due.replace(year=year)
        except ValueError:  # 2월 29일이 없는 해
            pass
        else:
            if candidate >= meeting_date:
                return candidate
        year += 1


def _weekday_date(weekday: int, rest: str, meeting_date: date) -> date | None:
    this_week = meeting_date + timedelta(days=weekday - meeting_date.weekday())
    for pattern, weeks in _WEEKS:
        stripped, found = pattern.subn(" ", rest)
        if found:
            due = this_week + timedelta(weeks=weeks)
            # 이미 지난 요일("이번 주 월요일"을 금요일에)은 기한일 수 없다.
            return None if due < meeting_date or _UNRESOLVABLE.search(stripped) else due
    if _UNRESOLVABLE.search(rest):
        return None
    if _NEXT.search(rest):
        return this_week + timedelta(weeks=1)
    if this_week > meeting_date or (this_week == meeting_date and _THIS.search(rest)):
        return this_week
    # 회의 당일의 요일을 그냥 말하면 다음 주로 읽는다. 당일이면 "오늘"이라고 한다.
    return this_week + timedelta(weeks=1)
