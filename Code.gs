/**
 * 관악산공원 새소리 선택실험 — 응답 배정·저장 서버 (구글 Apps Script)
 *
 * 하는 일
 *  1) assign : 응답자의 층(연령대|직업)을 받아 1~4군과 카드 블록(1·2)을 정해 준다.
 *              층마다 [1,2,3,4]를 무작위로 섞은 4칸짜리 묶음을 차례로 나눠 주므로
 *              같은 층 안에서 네 군이 고르게 채워진다(층화 블록 무작위 배정).
 *              카드 블록도 군마다 [1,2]를 섞은 2칸짜리 묶음으로 나눠 준다.
 *              (2026-12-02b) 자동 응답 방지: Cloudflare Turnstile 토큰을 확인한 뒤에만 배정한다.
 *  2) submit : 응답 한 건을 'responses' 시트에 한 줄로 저장한다.
 *              처음 보는 항목이 오면 열을 자동으로 추가하고, 같은 응답 번호가 다시 오면 무시한다.
 *              (2026-12-02b) 서버가 직접 확인한 값 두 개를 덧붙인다.
 *                srv_captcha   : 배정 때 캡챠 확인 결과 (ok / error / off / old / no_assign)
 *                srv_elapsed_s : 서버가 잰 배정 → 제출 시간(초). 휴대폰이 보내는 duration_s와 달리 조작할 수 없다
 *  3) lottery: 기프티콘 신청. 휴대폰 번호를 'lottery' 시트에 날짜와 함께 저장한다.
 *              (2026-12-02b) 끝까지 제출된 응답 하나당 한 번만 받는다.
 *              check 열: pass(캡챠 통과 + 충분한 응답 시간) / review(사람이 확인할 것)
 *              응답 번호는 lottery 시트에 저장하지 않아 응답 내용과 연결되지 않는다.
 *
 * 배포: 배포 → 새 배포 → 유형 '웹 앱' → 실행 계정 '나' → 액세스 '모든 사용자' → 배포
 *       나온 주소(…/exec)를 설문 사이트의 config.js ENDPOINT에 붙여 넣는다.
 * 고친 뒤 다시 올릴 때: 배포 → 배포 관리 → 연필(수정) → 버전 '새 버전' → 배포 (주소는 그대로)
 */

var SHEET_RESP = "responses";
var SHEET_ASSIGN = "assignments";
var SHEET_LOTTERY = "lottery";

// ---- 자동 응답 방지 설정 ------------------------------------------------------
// Cloudflare Turnstile 비밀 키(Secret Key). 비워 두면 캡챠 확인을 하지 않는다(srv_captcha = off).
// 이 값은 이 Apps Script 편집기에만 넣고, GitHub 같은 공개 저장소에는 올리지 않는다.
var TURNSTILE_SECRET = "0x4AAAAAAGcWXU7JlrwAKMjJ";
// (선택) 설문 사이트 주소의 호스트 이름. 예: "아이디.github.io". 비워 두면 확인하지 않는다.
var ALLOWED_HOSTNAME = "";
// 배정부터 제출까지 이 시간(초)보다 빠르면 기프티콘 신청을 check = review로 표시한다.
var MIN_ELAPSED_S = 120;

function doGet() {
  return json_({ ok: true, message: "설문 서버가 작동 중입니다." });
}

function doPost(e) {
  var req;
  try { req = JSON.parse(e.postData.contents); }
  catch (err) { return json_({ ok: false, error: "bad json" }); }

  // 캡챠 확인은 외부 요청이라 느릴 수 있으므로 잠금을 걸기 전에 한다
  var cap = null;
  if (req.action === "assign") {
    cap = verifyCaptcha_(req.captcha);
    if (cap === "fail" || cap === "none") return json_({ ok: false, error: "captcha", captcha: cap });
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);                 // 동시에 들어온 요청을 한 줄로 세운다
  try {
    if (req.action === "assign") return json_(assign_(req, cap));
    if (req.action === "submit") return json_(save_(req.record));
    if (req.action === "lottery") return json_(lottery_(req));
    return json_({ ok: false, error: "unknown action" });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

// ------------------------------------------------------------------ 캡챠 확인
/** ok: 통과 / fail: 실패 / none: 토큰 없음 / error: Cloudflare에 연결하지 못함(막지 않음) / off: 설정 안 함 */
function verifyCaptcha_(token) {
  if (!TURNSTILE_SECRET) return "off";
  if (!token) return "none";
  try {
    var res = UrlFetchApp.fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "post",
      payload: { secret: TURNSTILE_SECRET, response: String(token).slice(0, 2048) },
      muteHttpExceptions: true,
    });
    var out = JSON.parse(res.getContentText());
    if (!out.success) return "fail";
    if (ALLOWED_HOSTNAME && out.hostname !== ALLOWED_HOSTNAME) return "fail";
    return "ok";
  } catch (err) {
    return "error";
  }
}

// ------------------------------------------------------------------ 배정
function assign_(req, cap) {
  var stratum = String(req.stratum || "unknown");
  var props = PropertiesService.getScriptProperties();

  var g = nextFromQueue_(props, "grp_" + stratum, [1, 2, 3, 4]);
  var b = nextFromQueue_(props, "blk_" + g, [1, 2]);
  var seqKey = "seq_" + stratum;
  var seq = Number(props.getProperty(seqKey) || 0) + 1;
  props.setProperty(seqKey, String(seq));

  var sh = sheet_(SHEET_ASSIGN, ["time", "resp_id", "stratum", "seq_in_stratum", "group", "block", "captcha"]);
  if (sh.getRange(1, 7).getValue() !== "captcha") sh.getRange(1, 7).setValue("captcha");   // 예전 시트에 열 추가
  sh.appendRow([new Date(), String(req.resp_id || ""), stratum, seq, g, b, cap || ""]);
  return { ok: true, group: g, block: b, seq: seq };
}

/** 저장된 묶음에서 하나를 꺼낸다. 묶음이 비면 items를 무작위로 섞어 새로 만든다. */
function nextFromQueue_(props, key, items) {
  var q = JSON.parse(props.getProperty(key) || "[]");
  if (q.length === 0) q = shuffle_(items.slice());
  var v = q.shift();
  props.setProperty(key, JSON.stringify(q));
  return v;
}

function shuffle_(a) {
  for (var i = a.length - 1; i > 0; i--) {
    var j = Math.floor(Math.random() * (i + 1));
    var t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

/** assignments 시트에서 응답 번호로 배정 기록(시각, 캡챠 결과)을 찾는다 */
function findAssign_(rid) {
  if (!rid) return null;
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_ASSIGN);
  if (!sh || sh.getLastRow() < 2) return null;
  var hits = sh.getRange(2, 2, sh.getLastRow() - 1, 1)
    .createTextFinder(String(rid)).matchEntireCell(true).findAll();
  if (!hits.length) return null;
  var v = sh.getRange(hits[hits.length - 1].getRow(), 1, 1, 7).getValues()[0];
  return { time: v[0] instanceof Date ? v[0] : new Date(v[0]), captcha: String(v[6] || "") };
}

// ------------------------------------------------------------------ 저장
function save_(rec) {
  if (!rec || !rec.resp_id) return { ok: false, error: "empty record" };
  var sh = sheet_(SHEET_RESP, ["received_at", "resp_id"]);
  var header = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];

  // 같은 응답 번호가 이미 있으면 다시 저장하지 않는다(재전송 대비)
  var idCol = header.indexOf("resp_id") + 1;
  if (sh.getLastRow() > 1) {
    var found = sh.getRange(2, idCol, sh.getLastRow() - 1, 1)
      .createTextFinder(String(rec.resp_id)).matchEntireCell(true).findNext();
    if (found) return { ok: true, duplicate: true };
  }

  // 서버가 직접 확인한 값 (휴대폰이 보낸 같은 이름의 값은 덮어쓴다)
  var a = findAssign_(rec.resp_id);
  rec.srv_captcha = a ? (a.captcha || "old") : "no_assign";
  rec.srv_elapsed_s = a ? Math.round((new Date().getTime() - a.time.getTime()) / 1000) : "";

  // 처음 보는 항목은 오른쪽 끝에 열로 추가
  var keys = Object.keys(rec);
  var added = [];
  for (var i = 0; i < keys.length; i++) if (header.indexOf(keys[i]) < 0) added.push(keys[i]);
  if (added.length) {
    sh.getRange(1, header.length + 1, 1, added.length).setValues([added]);
    header = header.concat(added);
  }

  var row = header.map(function (h) {
    if (h === "received_at") return new Date();
    var v = rec[h];
    return v === undefined || v === null ? "" : v;
  });
  sh.appendRow(row);
  return { ok: true };
}

/** responses 시트에서 응답 번호로 상태와 서버 확인 값을 찾는다 */
function findResponse_(rid) {
  if (!rid) return null;
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_RESP);
  if (!sh || sh.getLastRow() < 2) return null;
  var header = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  var idCol = header.indexOf("resp_id") + 1;
  if (!idCol) return null;
  var hit = sh.getRange(2, idCol, sh.getLastRow() - 1, 1)
    .createTextFinder(String(rid)).matchEntireCell(true).findNext();
  if (!hit) return null;
  var row = sh.getRange(hit.getRow(), 1, 1, header.length).getValues()[0];
  var get = function (k) { var i = header.indexOf(k); return i < 0 ? "" : row[i]; };
  return { status: String(get("status")), captcha: String(get("srv_captcha")), elapsed: Number(get("srv_elapsed_s")) };
}

// ------------------------------------------------------------------ 기프티콘 신청
function lottery_(req) {
  var d = String(req.phone || "").replace(/[^0-9]/g, "");
  if (!/^01[016789][0-9]{7,8}$/.test(d)) return { ok: false, error: "bad_phone" };

  // 끝까지 제출된 응답에서만, 응답 하나당 한 번만 받는다
  var rid = String(req.resp_id || "");
  var resp = findResponse_(rid);
  if (!resp || resp.status !== "complete") return { ok: false, error: "not_complete" };
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty("claimed_" + rid)) return { ok: false, error: "claimed" };

  var phone = d.length === 11 ? d.slice(0, 3) + "-" + d.slice(3, 7) + "-" + d.slice(7)
                              : d.slice(0, 3) + "-" + d.slice(3, 6) + "-" + d.slice(6);
  var sh = sheet_(SHEET_LOTTERY, ["date", "phone", "src", "check"]);
  if (sh.getRange(1, 4).getValue() !== "check") sh.getRange(1, 4).setValue("check");   // 예전 시트에 열 추가
  sh.getRange(1, 2, sh.getMaxRows(), 1).setNumberFormat("@");   // 번호를 글자로 보관(앞자리 0 유지)
  if (sh.getLastRow() > 1) {
    var found = sh.getRange(2, 2, sh.getLastRow() - 1, 1)
      .createTextFinder(phone).matchEntireCell(true).findNext();
    if (found) return { ok: true, duplicate: true };
  }

  var capOk = resp.captcha === "ok" || resp.captcha === "off";
  var check = capOk && resp.elapsed >= MIN_ELAPSED_S ? "pass" : "review";
  props.setProperty("claimed_" + rid, "1");
  // 시각은 남기지 않고 날짜만 남긴다(응답 시각과 맞춰 보아 누구의 응답인지 추정하지 못하게)
  sh.appendRow([Utilities.formatDate(new Date(), "Asia/Seoul", "yyyy-MM-dd"), phone, String(req.src || ""), check]);
  return { ok: true };
}

// ------------------------------------------------------------------ 도구
function sheet_(name, header) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, header.length).setValues([header]);
    sh.setFrozenRows(1);
  }
  return sh;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/**
 * (선택) 조사 전에 한 번 실행하면 배정 기록을 처음부터 다시 시작한다. 응답 시트는 지우지 않는다.
 * 조사 중에는 실행하지 않는다. 기프티콘 신청 기록(claimed_)은 지우지 않는다.
 */
function resetAssignments() {
  var props = PropertiesService.getScriptProperties();
  var all = props.getProperties();
  Object.keys(all).forEach(function (k) {
    if (/^(grp_|blk_|seq_)/.test(k)) props.deleteProperty(k);
  });
}

/** 편집기에서 한 번 실행해 '외부 서비스 연결' 권한을 허용한다(캡챠 확인에 필요). 결과는 실행 로그에 나온다 */
function authorizeOnce() {
  Logger.log("캡챠 확인 결과(빈 토큰이므로 none 또는 off가 정상): " + verifyCaptcha_(""));
  var res = UrlFetchApp.fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify",
    { method: "post", payload: { secret: TURNSTILE_SECRET || "x", response: "x" }, muteHttpExceptions: true });
  Logger.log("Cloudflare 연결 확인: HTTP " + res.getResponseCode());
}
