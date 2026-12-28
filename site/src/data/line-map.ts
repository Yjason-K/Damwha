// 히어로 노선도의 재료. 공개 데모 시드(demo/seed)의 실제 발화다 — 화자·시각·문장은 전사 결과 그대로다(이전·다음 자리에만
// 나오는 발화는 줄인 것이 있다). `en`은 뜻풀이다. 음성은 `pnpm site line-audio`가 `stop` 발화를 잘라 public/media/line-map/에 둔다.
export type SpeakerNo = 1 | 2 | 3 | 4;

export interface Utterance {
  id: string;
  speaker: SpeakerNo;
  /** 회의 시작부터 초 */
  start: number;
  end: number;
  ko: string;
  en: string;
  /** 노선도에 역으로 서는 발화. 나머지는 역명판의 이전·다음 자리에만 나온다. */
  stop?: true;
}
export interface Conversation {
  id: string;
  title: { ko: string; en: string };
  utterances: Utterance[];
}

/** fe 토큰 `--spk-N-solid`의 N. 화자 1·2는 바로 아래 발화 점프 영상의 색과 같다. 앱은 화면마다 나온 순서로 색을
 *  주므로 화자 관리 화면 캡처와는 다르다. */
export const SPEAKER_TOKEN: Record<SpeakerNo, number> = { 1: 2, 2: 1, 3: 4, 4: 3 };

/** 처음 열었을 때 서 있는 역 — 발화 점프 영상이 도착하는 그 발화다. */
export const FIRST_STOP = "utt_631";

export const CONVERSATIONS: Conversation[] = [
  {
    id: "mtg_5",
    title: { ko: "v0와 Cursor가 불러온 프론트엔드 숙련도 논쟁", en: "The front-end skills debate" },
    utterances: [
      { id: "utt_590", speaker: 1, start: 368.19, end: 384.69, ko: "결국 우리가 어디에 가치를 두느냐의 문제겠군요.", en: "So it comes down to what we choose to value." },
      { id: "utt_591", speaker: 2, start: 385.03, end: 387.61, ko: "기본기가 여전히 중요하다는 입장이시죠.", en: "Your position is that fundamentals still matter.", stop: true },
      { id: "utt_592", speaker: 1, start: 387.83, end: 396.31, ko: "네, 시스템 추상화가 깊어질수록 역설적이게도 그 기초를 꿰뚫어보는 통찰력이 그 어느 때보다 중요해졌습니다.", en: "Yes. The deeper the abstraction gets, the more it matters to see through to the foundations.", stop: true },
      { id: "utt_593", speaker: 2, start: 396.31, end: 407.89, ko: "그리고 저는 AI가 피할 수 없는 흐름이자 우리의 능력을 확장해줄 가장 강력한 도구라는 점을 다시 강조하고 싶습니다. 모든 개발자가 바닥부터 다 만들 필요는 없으니까요.", en: "And I want to stress again that AI is unavoidable, and the strongest tool we have to extend our abilities. Not every developer has to build everything from scratch.", stop: true },
      { id: "utt_594", speaker: 1, start: 408.11, end: 409.57, ko: "진입 장벽의 문제군요.", en: "So it's about the barrier to entry.", stop: true },
      { id: "utt_595", speaker: 2, start: 409.81, end: 419.77, ko: "네, AI를 통해 장벽이 낮아지고 더 많은 사람들이 자신만의 아이디어를 빠르게 세상에 선보일 수 있다는 건 분명 기술이 가져다 준 엄청난 축복입니다.", en: "Yes. AI lowering that barrier, so more people can get their ideas out quickly, is a real blessing." },
    ],
  },
  {
    id: "mtg_6",
    title: { ko: "AI 코딩이 만든 가짜 생산성의 함정", en: "The fake-productivity trap of AI coding" },
    utterances: [
      { id: "utt_628", speaker: 1, start: 278.04, end: 288.84, ko: "이유가 있나요? 예전 같으면 주니어가 에러를 냈을 때 진짜 밤을 새워가면서 원인을 찾고 그러면서 시스템 전체 구조를 머릿속에 새겼을 거란 말이죠.", en: "A junior who hit an error used to stay up all night finding the cause, and learned the whole system by doing it." },
      { id: "utt_629", speaker: 2, start: 289.06, end: 292.48, ko: "아, 자기만의 그 인지적 지도를 그리는 과정이 있었죠?", en: "Ah, they were drawing their own cognitive map, weren't they?", stop: true },
      { id: "utt_630", speaker: 1, start: 292.48, end: 304.82, ko: "그렇죠. 근데 지금은 AI가 1초 만에 겉보기에 멀쩡한 코드로 그냥 덮어 씌워버리잖아요. 고민과 실패의 과정을 AI한테 아웃소싱해버리는 겁니다. 음,", en: "Right. But now AI papers over it with fine-looking code in a second. The struggling and failing gets outsourced to AI.", stop: true },
      { id: "utt_631", speaker: 2, start: 305.14, end: 311.62, ko: "시스템을 온전히 이해할 기회를 빼앗긴다. 인지적 부채가 쌓인다는 주장은 확실히 설득력이 있네요.", en: "They lose the chance to fully understand the system. The argument that cognitive debt piles up is certainly convincing.", stop: true },
      { id: "utt_632", speaker: 1, start: 311.84, end: 314.04, ko: "네, 아주 심각한 장기적 문제입니다.", en: "Yes, it's a very serious long-term problem.", stop: true },
      { id: "utt_633", speaker: 2, start: 314.04, end: 322.7, ko: "하지만 그렇기 때문에 더더욱 앞으로의 개발자들은 단순히 코드 짜는 사람이 아니라 시스템 전체를 조망하는 건축가가 되어야 하는 것 아닐까요?", en: "But isn't that exactly why developers should become architects who survey the whole system, not just people who write code?", stop: true },
      { id: "utt_634", speaker: 1, start: 322.92, end: 324.76, ko: "무슨 말씀이신지는 알겠습니다.", en: "I see what you mean." },
    ],
  },
  {
    id: "mtg_7",
    title: { ko: "AI가 내 머릿속 미지를 사냥하게 하라", en: "Let AI hunt the unknowns in your head" },
    utterances: [
      { id: "utt_670", speaker: 3, start: 257.19, end: 267.21, ko: "아하 융통성이 없어지는군요. 그럼 반대로 네가 똑똑하니까 그냥 알아서 유연하게 잘해봐 이렇게 좀 모호하게 지시하면 어떻게 되나요? 그때", en: "So it gets rigid. What if I go the other way and just say, you're smart, figure it out?" },
      { id: "utt_671", speaker: 4, start: 267.21, end: 276.79, ko: "바로 반대쪽 낭떨어집니다. 대형 언어모델들은요, 기본적으로 진공상태를 되게 싫어해요. 정보가 비어있으면 막 자기 스스로 그 빈칸을 어떻게든 채우려고 하거든요.", en: "That's the cliff on the other side. Large language models hate a vacuum. If information is missing, they try to fill the blank themselves.", stop: true },
      { id: "utt_672", speaker: 3, start: 277.03, end: 278.91, ko: "오, 알아서 빈칸을 채운다고요?", en: "Oh, they fill in the blanks on their own?", stop: true },
      { id: "utt_673", speaker: 4, start: 279.05, end: 290.17, ko: "네. 그래서 모호한 지시를 받으면 자기가 학습한 방대한 인터넷 데이터의 그 통계적인 평균치나 아니면 업계의 되게 일반적인 관행, 이런 걸 가져와서 자기 맘대로 막 채워버려요.", en: "Yes. Given a vague instruction, they fill it with the statistical average of their training data, or with common industry practice.", stop: true },
      { id: "utt_674", speaker: 3, start: 290.17, end: 298.45, ko: "아 만약에 우리 프로젝트가 그런 흔한 관행이랑 조금이라도 다른 특수한 상황이면 진짜 완전히 쓸모없는 결과물이 나와버리겠네요.", en: "So if our project differs even slightly from common practice, the result would be completely useless.", stop: true },
      { id: "utt_675", speaker: 4, start: 298.61, end: 308.35, ko: "맞아요. 완전 질레마죠? 꽉 주면 숨막혀 줍고 느슨하게 주면 날아가 버리니까요.", en: "Exactly. It's a real dilemma: hold it tight and it suffocates, hold it loose and it flies away." },
    ],
  },
];

export const clock = (sec: number) => `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
