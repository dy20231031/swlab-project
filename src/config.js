// 복습일 계산과 학습 화면의 안내 문구가 같은 기준을 사용한다.
export const REVIEW_THRESHOLD = 0.10;
export const MAX_REVIEW_DAYS = 14;
export const INITIAL_SECONDS_PER_WORD = 30;
export const MIN_WORDS_FOR_ADJUSTMENT = 3;

// 단어 등록, 답안 입력, 백업 복원에서 같은 길이를 허용한다.
export const MAX_WORD_LENGTH = 100;
export const MAX_MEANING_LENGTH = 240;

export const MS_PER_SECOND = 1000;
export const SECONDS_PER_MINUTE = 60;
export const SECONDS_PER_DAY = 24 * 60 * SECONDS_PER_MINUTE;
export const MS_PER_DAY = SECONDS_PER_DAY * MS_PER_SECOND;
