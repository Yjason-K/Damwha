/** 복수형 키는 ko에도 `_one`·`_other`를 둘 다 둬야 모양이 같다. */
export type LocaleShape<T> = {
  [K in keyof T]: T[K] extends string ? string : LocaleShape<T[K]>;
};
