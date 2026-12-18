// no-deps.test.cjs가 ESM 문맥의 조건부 export 해석을 보려고 부른다.
export const resolveFromEsm = (spec) => import.meta.resolve(spec);
