// ============================================================
// 설정 파일 — 배포할 때 이 파일의 ENDPOINT 한 줄만 바꾸면 됩니다.
// ============================================================
window.SURVEY_CONFIG = {
  // 구글 Apps Script를 "웹 앱"으로 배포한 뒤 받은 주소(…/exec)를 따옴표 안에 붙여넣으세요.
  // 비워 두면 '미리보기 모드'로 동작합니다(배정은 기기에서 무작위, 응답은 저장되지 않음).
  ENDPOINT: "https://script.google.com/macros/s/AKfycbz0o9Wvh6PkYENyXBB8-ECeEDzuCpkFIx99uUZbudW32MHnS3Zl6YnZJPc822Oy4NdP/exec",

  // 대학교·학과 이름 (동의 화면에 나옵니다)
 UNIVERSITY: "서울대학교",
DEPARTMENT: "산림환경학과 녹색전환경제학실",

  // 청취 강제: 이 비율 이상 들어야 다음으로 넘어갑니다 (0.97 = 30초 중 약 29초)
  MUST_LISTEN_RATIO: 0.97,

  // 서버 응답을 기다리는 최대 시간(밀리초). 넘으면 기기에서 무작위 배정합니다.
  ASSIGN_TIMEOUT_MS: 8000,
  TURNSTILE_SITEKEY: "0x4AAAAAAGcWXU7JlrwAKMjJ",
};
