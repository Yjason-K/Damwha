# 의미 검색이 빠졌을 때의 검색 구현 계획

**Spec:** [`../specs/2026-12-24-search-degrade-design.md`](../specs/2026-12-24-search-degrade-design.md)

- [ ] be: `search.repository.spec.ts`에 낱말 검색 테스트를 넣고 실패를 확인한다.
- [ ] fe: `meeting.test.tsx`에 안내와 재검색 테스트를 넣고 실패를 확인한다.
- [ ] be: `SearchRepository.keyword`를 낱말 단위로 바꾼다.
- [ ] fe: `useSearch`가 `degraded`를 돌려주고 `AppShell`이 안내를 띄운다.
- [ ] be: 임베딩 제한 시간을 3초로 늘린다.
- [ ] 데모 덤프를 올린 일회용 DB에서 임베딩을 끄고 켜며 화면을 확인한다.
