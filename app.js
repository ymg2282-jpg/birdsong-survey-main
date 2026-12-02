/* 관악산공원 새소리 선택실험 — 현장 웹 설문
 * 구조: STEPS 배열의 단계를 차례로 보여 주고, 응답은 R(한 줄짜리 기록)에 모은다.
 * 마지막에 R을 구글 Apps Script로 보내 시트에 한 줄로 저장한다.
 */
(() => {
  "use strict";
  const C = window.SURVEY_CONFIG, D = window.SURVEY_DESIGN;
  const app = document.getElementById("app");
  const bar = document.getElementById("bar");
  const params = new URLSearchParams(location.search);
  const DEMO = !C.ENDPOINT;
  // 기프티콘 안내 (2026-12-02 변경: 추첨 20명 → 응답자 전원, 선착순 150명)
  // 바꾸려면 아래 값을 고치거나 config.js에 LOTTERY: { LIMIT: 120 } 처럼 넣는다
  // 서버(Code.gs)와 시트는 그대로 쓴다: 번호는 계속 lottery 시트에 날짜·번호·src만 저장된다
  const LOT = Object.assign({
    LIMIT: 150,
    PRIZE: "메가커피 아메리카노(HOT) 기프티콘",
    WHEN: "12월 8일(화) 오후 1시",
    KEEP: "기프티콘 발송이 끝나면 바로 파기하며, 늦어도 조사 종료 후 1개월 안에 파기합니다",
  }, C.LOTTERY || {});
  // 한 기기에서 한 번만 참여. 조사원 기기처럼 여러 사람이 쓰는 경우 주소 끝에 ?again=1 을 붙이면 풀린다
  const DONE_KEY = "bs_main_done_v1";            // 본조사 저장소 전용 이름(예비조사 저장소와 같은 github.io 주소라 저장 공간이 겹치지 않게)
  const alreadyDone = () => { try { return !!localStorage.getItem(DONE_KEY); } catch (e) { return false; } };
  const markDone = () => { try { localStorage.setItem(DONE_KEY, new Date().toISOString()); } catch (e) { /* 저장 공간 없음 */ } };

  // ---------------------------------------------------------------- 도구
  const rnd = (n) => { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % n; };
  const shuffle = (arr) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const nowS = () => performance.now() / 1000;
  const won = (n) => n.toLocaleString("ko-KR") + "원";
  function el(tag, attrs = {}, kids = []) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") e.className = v;
      else if (k === "html") e.innerHTML = v;
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) e.setAttribute(k, v === true ? "" : v);
    }
    for (const k of [].concat(kids)) if (k != null) e.append(k.nodeType ? k : document.createTextNode(k));
    return e;
  }
  const P = (text, cls) => el("p", cls ? { class: cls } : {}, text);
  const ICON_PLAY = '<svg viewBox="0 0 24 24"><path d="M7 4.5v15l13-7.5z"/></svg>';
  const ICON_PAUSE = '<svg viewBox="0 0 24 24"><path d="M6 4h4.5v16H6zM13.5 4H18v16h-4.5z"/></svg>';
  const BIRD = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 14.5c0-4.4 3.4-7.6 8-7.6 1.9 0 3.4.6 4.6 1.8l3.6-1.1-1.9 2.8c.6.9.9 2 .9 3.2 0 4.2-3.5 6.4-8 6.4H8.3l-4.1 2.6 1.3-3.6c-1.3-1.1-2-2.6-2-4.5z"/><circle cx="15.2" cy="11.2" r="1" fill="#fff"/></svg>';
  const birds = (n) => el("div", { class: "birds", "aria-label": `새 ${n}종`, html: BIRD.repeat(n) });

  function codeId() {
    const al = "ACDEFHJKMNPRTUVWXY34679";
    let s = ""; for (let i = 0; i < 5; i++) s += al[rnd(al.length)];
    return s;
  }

  // ---------------------------------------------------------------- 기록
  const R = {
    resp_id: codeId(),
    started_at: new Date().toISOString(),
    mode: DEMO ? "demo" : "live",
    design_ver: (window.SURVEY_DESIGN && window.SURVEY_DESIGN.VERSION) || "pilot",   // 카드 설계 판
    form_ver: "2026-12-02b",   // 문구 판: 12-02b부터 자동 응답 방지(Turnstile) 추가. 12-02부터 기프티콘 전원 지급(선착순 150명). 이전 2026-11-24b는 추첨 20명
    src: (params.get("src") || "direct").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 30),   // 모집 경로: QR 주소 끝의 ?src=field 등
    status: "in_progress",
    ua: navigator.userAgent.slice(0, 160),
  };
  let G = null;               // 배정된 군 정보
  let cardOrder = [];         // 보여 줄 카드 순서 (설계상 번호 1~6)
  let currentAudio = null;    // 동시에 하나만 재생
  let demoForce = 0;          // 미리보기 모드에서 고른 군

  // ---------------------------------------------------------------- 자동 응답 방지 (Cloudflare Turnstile)
  // config.js에 TURNSTILE_SITEKEY가 있을 때만 쓴다. 층 문항 화면에 확인 상자를 띄우고,
  // 받은 토큰을 배정 요청에 실어 보내면 서버(Code.gs)가 Cloudflare에 진짜인지 확인한다.
  const CAP = { on: !!C.TURNSTILE_SITEKEY && !DEMO, failed: false, id: null, token: "", waiters: [] };
  if (CAP.on) {
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    s.onerror = () => { CAP.failed = true; R.captcha_load = "fail"; capSet(""); };
    document.head.appendChild(s);
  }
  function capSet(tok) { CAP.token = tok || ""; const w = CAP.waiters; CAP.waiters = []; w.forEach((f) => f()); }
  function capMount(box) {
    if (!CAP.on) return;
    const holder = el("div", { class: "captcha", style: "margin:16px 0 4px;min-height:65px" });
    box.append(holder, P("자동 응답을 막기 위한 확인입니다. 보통 저절로 끝나요.", "muted"));
    const go = () => {
      try {
        CAP.token = "";
        CAP.id = window.turnstile.render(holder, {
          sitekey: C.TURNSTILE_SITEKEY,
          language: "ko",
          callback: (t) => capSet(t),
          "expired-callback": () => { CAP.token = ""; },
          "error-callback": (code) => { R.captcha_err = String(code).slice(0, 40); capSet(""); },
        });
      } catch (e) { R.captcha_err = String(e).slice(0, 40); capSet(""); }
    };
    if (window.turnstile) { go(); return; }
    let n = 0;
    const t = setInterval(() => {
      n += 1;
      if (window.turnstile) { clearInterval(t); go(); }
      else if (CAP.failed || n > 100) { clearInterval(t); if (!CAP.failed) { CAP.failed = true; R.captcha_load = "timeout"; capSet(""); } }
    }, 200);
  }
  function capReset() {
    CAP.token = "";
    if (window.turnstile && CAP.id !== null) { try { window.turnstile.reset(CAP.id); } catch (e) { /* 무시 */ } }
  }
  /** 토큰을 최대 ms만큼 기다린다. 확인 상자를 못 불러왔거나 시간이 지나면 빈 값 */
  function capToken(ms) {
    if (!CAP.on) return Promise.resolve("");
    if (CAP.token || CAP.failed) return Promise.resolve(CAP.token);
    return new Promise((res) => {
      const done = () => { clearTimeout(t); res(CAP.token); };
      const t = setTimeout(() => { CAP.waiters = CAP.waiters.filter((f) => f !== done); res(CAP.token); }, ms);
      CAP.waiters.push(done);
    });
  }

  // ---------------------------------------------------------------- 서버 통신
  async function post(payload, timeoutMs) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs || 15000);
    try {
      // 본문을 문자열로 보내면 text/plain 요청이 되어 Apps Script와 바로 통신된다
      const res = await fetch(C.ENDPOINT, { method: "POST", body: JSON.stringify(payload), signal: ctl.signal });
      return await res.json();
    } finally { clearTimeout(t); }
  }

  function stratumOf() {
    const age = R.q3 <= 2 ? "19-39" : R.q3 <= 4 ? "40-59" : "60+";
    const job = R.q4 === 1 ? "student" : (R.q4 === 2 || R.q4 === 3) ? "work" : "other";
    return age + "|" + job;
  }

  /** 군 배정. 캡챠가 거절되어 다시 확인해야 하면 "captcha"를 돌려준다 */
  async function assign() {
    R.stratum = stratumOf();
    const fg = Number(params.get("g") || demoForce), fb = Number(params.get("b"));
    let g, b, src;
    if (fg >= 1 && fg <= 4) { g = fg; b = fb === 2 ? 2 : 1; src = "forced_url"; }
    else if (DEMO) { g = 1 + rnd(4); b = 1 + rnd(2); src = "demo_local"; }
    else {
      const token = await capToken(10000);
      try {
        const r = await post({ action: "assign", stratum: R.stratum, resp_id: R.resp_id, captcha: token }, C.ASSIGN_TIMEOUT_MS);
        if (r && r.error === "captcha") {
          R.captcha_fail = (R.captcha_fail || 0) + 1;
          // 확인 상자를 다시 풀 수 있으면 한 번 더 시도하게 하고, 그래도 안 되면 기기 배정으로 계속한다(서버에 기록이 남지 않음)
          if (token && !CAP.failed && R.captcha_fail < 2) return "captcha";
          throw new Error("captcha_" + (r.captcha || "fail"));
        }
        if (!r || !r.ok) throw new Error((r && r.error) || "assign failed");
        g = r.group; b = r.block; R.assign_seq = r.seq; src = "server";
      } catch (e) {
        g = 1 + rnd(4); b = 1 + rnd(2); src = "local_fallback"; R.assign_error = String(e).slice(0, 100);
      }
    }
    G = Object.assign({ id: g, block: b }, D.GROUPS[g]);
    R.group = g; R.block = b; R.present = G.present; R.pay = G.pay; R.assign_source = src;
    cardOrder = shuffle([1, 2, 3, 4, 5, 6]);
    R.card_order = cardOrder.join("-");
    return "ok";
  }

  const PENDING = "bs_main_pending_v1";        // 보내지 못한 응답 보관함(예비조사판과 따로)
  const pending = () => { try { return JSON.parse(localStorage.getItem(PENDING) || "[]"); } catch (e) { return []; } };
  const setPending = (a) => { try { localStorage.setItem(PENDING, JSON.stringify(a)); } catch (e) { /* 저장 공간 없음 */ } };
  async function flushPending() {
    if (DEMO) return true;
    let q = pending(); const left = [];
    for (const rec of q) {
      try { const r = await post({ action: "submit", record: rec }); if (!r || !r.ok) left.push(rec); }
      catch (e) { left.push(rec); }
    }
    setPending(left);
    return left.length === 0;
  }
  /** 시트의 열 순서를 모든 군에서 같게 하려고, 정해진 순서의 모든 항목을 (빈칸 포함) 담아 보낸다 */
  function ordered() {
    const L = D.LEVEL_KEYS, canon = ["resp_id", "status", "mode", "design_ver", "form_ver", "src", "started_at", "finished_at", "duration_s",
      "stratum", "group", "block", "present", "pay", "assign_source", "assign_seq", "assign_error",
      "consent", "q1", "q2", "q3", "q4",
      "check1_listen_s", "check1_plays", "check1_done", "check2_listen_s", "check2_plays", "check2_done",
      "q5", "q5_try1", "q5_try2", "q5_attempts", "q5_pass", "q6", "q7", "q8", "q9", "blind_order"];
    L.forEach((k) => canon.push(`blind_pos_${k}`, `blind_${k}_listen_s`, `blind_${k}_plays`, `blind_${k}_done`, `q10_${k}`, `q11_${k}`, `q12_${k}`));
    L.forEach((k) => canon.push(`q13_${k}`, `level_replay_${k}`));
    canon.push("card_order");
    for (let n = 1; n <= 6; n++) canon.push(`card${n}_pos`, `card${n}_swap`, `card${n}_choice`, `card${n}_replays`);
    canon.push("q20", "q21", "q22", "q23", "q23_1", "q23_2", "q23_3", "q23_4", "all_sq", "q24", "q24b",
      "q25", "q26", "q27", "q28", "q29", "q30", "q31", "q32");
    STEPS.forEach((st) => canon.push("t_" + st.id));
    canon.push("ua");
    const out = {};
    canon.forEach((k) => { out[k] = R[k] === undefined ? "" : R[k]; });
    Object.keys(R).forEach((k) => { if (!(k in out)) out[k] = R[k]; });
    return out;
  }
  async function submit() {
    R.finished_at = new Date().toISOString();
    R.duration_s = Math.round((Date.parse(R.finished_at) - Date.parse(R.started_at)) / 1000);
    if (DEMO) return "demo";
    setPending(pending().concat([ordered()]));       // 먼저 기기에 보관하고
    return (await flushPending()) ? "saved" : "queued";   // 그다음 전송
  }

  // ---------------------------------------------------------------- 화면 틀
  let pageReady = () => true, pageNext = null, stepStart = 0, refreshHint = () => {};
  function page({ title, build, ready, next, label, hint }) {
    stopAudio();
    app.innerHTML = ""; window.scrollTo(0, 0);
    const body = el("div");
    if (DEMO && R.status === "in_progress") body.append(el("div", { class: "badge" }, "미리보기 모드: 응답이 저장되지 않아요"));
    if (title) body.append(el("h1", {}, title));
    app.append(body);
    const btn = el("button", { class: "next", type: "button" }, label || "다음");
    const hintEl = el("div", { class: "hint" });
    const nav = el("div", { class: "nav" }, el("div", { class: "inner" }, [btn, hintEl]));
    app.append(nav);
    pageReady = ready || (() => true);
    pageNext = next;
    refreshHint = () => {
      const ok = pageReady();
      btn.disabled = !ok;
      hintEl.textContent = ok ? "" : (typeof hint === "function" ? hint() : (hint || "모든 문항에 답해 주세요"));
    };
    btn.addEventListener("click", async () => {
      if (!pageReady() || btn.dataset.busy) return;
      btn.dataset.busy = "1";
      try { if (pageNext) { const stay = await pageNext(btn); if (stay === "stay") { delete btn.dataset.busy; refreshHint(); return; } } }
      finally { delete btn.dataset.busy; }
      advance();
    });
    if (build) build(body);
    refreshHint();
    return { body, btn };
  }
  const refresh = () => refreshHint();

  // ---------------------------------------------------------------- 문항 부품
  function qwrap(num, label, inner) {
    return el("div", { class: "q" }, [
      el("div", { class: "q-label" }, [num ? el("span", { class: "q-num" }, num) : null, label]),
      inner,
    ]);
  }
  function radio(key, num, label, options, onPick) {
    const btns = options.map((o, i) => {
      const b = el("button", { class: "opt", type: "button", "aria-pressed": R[key] === i + 1 ? "true" : "false" },
        [el("span", { class: "dot" }), el("span", {}, o)]);
      b.addEventListener("click", () => {
        R[key] = i + 1; btns.forEach((x, j) => x.setAttribute("aria-pressed", j === i ? "true" : "false"));
        if (onPick) onPick(i + 1); refresh();
      });
      return b;
    });
    return qwrap(num, label, el("div", { class: "opts" }, btns));
  }
  function checks(key, num, label, options, exclusiveLast) {
    const sel = new Set();
    const btns = options.map((o, i) => {
      const b = el("button", { class: "opt check", type: "button", "aria-pressed": "false" }, [el("span", { class: "dot" }), el("span", {}, o)]);
      b.addEventListener("click", () => {
        if (sel.has(i)) sel.delete(i); else {
          sel.add(i);
          if (exclusiveLast) { if (i === options.length - 1) [...sel].forEach((j) => j !== i && sel.delete(j)); else sel.delete(options.length - 1); }
        }
        btns.forEach((x, j) => x.setAttribute("aria-pressed", sel.has(j) ? "true" : "false"));
        options.forEach((_, j) => { R[`${key}_${j + 1}`] = sel.has(j) ? 1 : 0; });
        R[key] = [...sel].sort().map((j) => j + 1).join(";") || undefined;
        refresh();
      });
      return b;
    });
    return qwrap(num, label, el("div", { class: "opts" }, btns));
  }
  function scale(key, num, label, n, left, right) {
    const pts = [];
    for (let v = 1; v <= n; v++) {
      const b = el("button", { class: "pt", type: "button", "aria-pressed": "false", "aria-label": String(v) }, String(v));
      b.addEventListener("click", () => { R[key] = v; pts.forEach((x, j) => x.setAttribute("aria-pressed", j === v - 1 ? "true" : "false")); refresh(); });
      pts.push(b);
    }
    return qwrap(num, label, el("div", { class: "scale" }, [el("div", { class: "pts" }, pts), el("div", { class: "ends" }, [el("span", {}, "1 " + left), el("span", {}, n + " " + right)])]));
  }
  function countPick(key, num, label) {
    const vals = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const btns = [];
    const mk = (v, text) => {
      const b = el("button", { class: "pt", type: "button", "aria-pressed": "false" }, text);
      b.addEventListener("click", () => { R[key] = v; btns.forEach((x) => x.setAttribute("aria-pressed", x === b ? "true" : "false")); refresh(); });
      btns.push(b); return b;
    };
    const row1 = el("div", { class: "pts" }, vals.slice(0, 6).map((v) => mk(v, String(v))));
    const row2 = el("div", { class: "pts" }, vals.slice(6).map((v) => mk(v, v === 10 ? "10+" : String(v))));
    const dk = mk(-1, "잘 모르겠다");
    return qwrap(num, label, el("div", { class: "scale" }, [row1, row2, el("div", { class: "pts" }, [dk])]));
  }
  function numberQ(key, num, label, unit, max) {
    const inp = el("input", { class: "num", type: "number", inputmode: "numeric", min: "0", max: String(max), step: "1", placeholder: "0" });
    inp.addEventListener("input", () => {
      const v = inp.value === "" ? undefined : Math.max(0, Math.min(max, Math.round(Number(inp.value))));
      R[key] = Number.isFinite(v) ? v : undefined; refresh();
    });
    return qwrap(num, label, el("div", { class: "unit-row" }, [inp, el("span", { class: "unit" }, unit)]));
  }

  // ---------------------------------------------------------------- 오디오
  function stopAudio() { if (currentAudio) { currentAudio.pause(); currentAudio = null; } }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && currentAudio && !currentAudio.paused) { currentAudio.pause(); currentAudio._hiddenPause = true; }
  });

  /** 청취 강제 플레이어. key_listen_s(실제 들은 초), key_plays(재생 횟수), key_done(끝까지 들음)을 기록 */
  function player(src, name, key, { must = true, onUnlock } = {}) {
    const a = new Audio(src); a.preload = "auto";
    let listened = 0, last = 0, unlocked = !must, started = false;
    R[key + "_listen_s"] = 0; R[key + "_plays"] = 0; R[key + "_done"] = 0;
    const btn = el("button", { class: "play", type: "button", "aria-label": "재생", html: ICON_PLAY });
    const fill = el("div", { class: "fill" });
    const status = el("div", { class: "status" }, must ? "▶를 눌러 끝까지 들어 주세요" : "▶를 눌러 들어 보세요");
    const box = el("div", { class: "player" }, [el("div", { class: "row" }, [btn, el("div", { class: "meta" }, [el("div", { class: "name" }, name), el("div", { class: "track" }, fill), status])])]);
    const dur = () => (Number.isFinite(a.duration) && a.duration > 0 ? a.duration : 30);
    const save = () => { R[key + "_listen_s"] = Math.round(listened * 10) / 10; };
    btn.addEventListener("click", () => {
      if (a.paused) {
        if (currentAudio && currentAudio !== a) currentAudio.pause();
        currentAudio = a; a._hiddenPause = false;
        if (a.ended || a.currentTime >= dur() - 0.05) a.currentTime = 0;
        a.play().catch(() => { status.textContent = "재생이 막혔어요. 다시 눌러 주세요"; });
      } else a.pause();
    });
    a.addEventListener("play", () => {
      if (a.currentTime < 0.3) R[key + "_plays"] += 1;
      last = a.currentTime; started = true;
      btn.innerHTML = ICON_PAUSE; btn.setAttribute("aria-label", "일시정지");
      if (!unlocked) status.textContent = "듣는 중…";
    });
    a.addEventListener("pause", () => {
      btn.innerHTML = ICON_PLAY; btn.setAttribute("aria-label", "재생");
      if (!unlocked && !a.ended) status.textContent = a._hiddenPause ? "화면을 벗어나 멈췄어요. ▶를 눌러 이어서 들어 주세요" : "멈춤 — ▶를 눌러 이어서 들어 주세요";
    });
    a.addEventListener("timeupdate", () => {
      const d = a.currentTime - last;
      if (!a.paused && d > 0 && d < 1.5) listened += d;
      last = a.currentTime; save();
      fill.style.width = Math.min(100, (a.currentTime / dur()) * 100) + "%";
      if (!unlocked && listened >= dur() * C.MUST_LISTEN_RATIO) unlock();
    });
    a.addEventListener("ended", () => {
      fill.style.width = "100%"; save();
      if (!unlocked && listened >= dur() * C.MUST_LISTEN_RATIO) unlock();
      if (!unlocked) status.textContent = "처음부터 끝까지 이어서 들어 주세요. ▶를 다시 눌러 주세요";
    });
    function unlock() {
      unlocked = true; R[key + "_done"] = 1; box.classList.add("done");
      status.textContent = must ? "다 들었어요 ✓ 다시 들어도 됩니다" : "다시 들어도 됩니다";
      if (onUnlock) onUnlock(); refresh();
    }
    box.isUnlocked = () => unlocked;
    box.started = () => started;
    return box;
  }
  /** 선택카드·수준 카드의 작은 다시 듣기 버튼 (강제 없음) — 재생 횟수만 기록 */
  function miniPlay(level, countKey, label) {
    const a = new Audio(`audio/${level}.mp3`); a.preload = "none";
    const b = el("button", { class: "mini-play", type: "button", html: ICON_PLAY + "<span>" + (label || "듣기") + "</span>" });
    b.addEventListener("click", () => {
      if (a.paused) { if (currentAudio && currentAudio !== a) currentAudio.pause(); currentAudio = a; a.currentTime = 0; a.play().catch(() => {}); R[countKey] = (R[countKey] || 0) + 1; }
      else a.pause();
    });
    a.addEventListener("play", () => b.classList.add("playing"));
    a.addEventListener("pause", () => b.classList.remove("playing"));
    return b;
  }

  // ---------------------------------------------------------------- 공통 문구
  const payText = () => G.pay === "money"
    ? [P("이 사업에는 관악산공원 생태보전 기금이 필요합니다. 사업이 시행되면 방문객과 시민이 매년 정해진 금액을 기금으로 냅니다. 기금은 새집 설치, 열매나무 심기, 시민 조류조사에만 쓰입니다."),
       P("내신 돈만큼 다른 곳에 쓸 돈이 줄어든다는 점을 생각해 주세요.", "muted")]
    : [P("이 사업에는 시민의 참여가 필요합니다. 사업이 시행되면 방문객과 시민이 매년 정해진 시간만큼 시민봉사단으로 새집 설치, 열매나무 심기, 시민 조류조사에 직접 참여합니다. 봉사시간은 공식 인증(1365 등)되지 않습니다."),
       P("쓰신 시간만큼 다른 일을 할 시간이 줄어든다는 점을 생각해 주세요.", "muted")];
  const payLabel = (lv) => G.pay === "money" ? won(D.PAY_WON[lv]) : D.PAY_HOUR[lv] + "시간";
  const payRow = () => G.pay === "money" ? "매년 낼 기금" : "매년 참여할 시간";
  const isSound = () => G && G.present === "sound";

  // ---------------------------------------------------------------- 단계
  const blindLevels = shuffle(D.LEVEL_KEYS);
  const BLIND_NAMES = ["숲 가", "숲 나", "숲 다"];
  let q5Attempts = 0;

  const STEPS = [
    { id: "consent", render: () => page({
      title: "관악산공원의 새와 숲에 대한 설문",
      build: (b) => {
        b.append(el("div", { class: "box" }, [
          P(`안녕하세요. 이 설문은 ${C.UNIVERSITY} ${C.DEPARTMENT} 수업 과제로, 관악산공원의 새와 숲 관리에 대한 의견을 묻습니다.`),
          el("ul", { class: "plain" }, [
            el("li", {}, "약 10분 걸립니다."),
            el("li", {}, "설문에서는 이름과 연락처를 묻지 않습니다."),
            el("li", {}, "설문에 나오는 사업은 이 조사를 위해 만든 가상의 사업입니다. 관악구청이나 공원 관리 기관이 실제로 추진하는 사업이 아닙니다."),
            el("li", {}, "응답은 수업 과제 보고서 작성에만 쓰이고, 언제든 그만두실 수 있습니다."),
            el("li", {}, `끝까지 응답하신 분께 ${LOT.PRIZE}을 드립니다(선착순 ${LOT.LIMIT}명, ${LOT.WHEN} 문자 발송). 받기는 선택이며, 받으실 휴대폰 번호는 설문 응답과 연결되지 않습니다.`),
            el("li", {}, "정답은 없습니다. 평소 생각하시는 그대로 답해 주세요."),
          ]),
        ]));
        b.append(radio("consent", "", "위 내용을 이해했고 참여에 동의하십니까?", ["동의합니다", "동의하지 않습니다"]));
        if (DEMO && !params.get("g")) {
          const names = ["무작위", "1군 숫자·돈", "2군 숫자·봉사", "3군 소리·돈", "4군 소리·봉사"];
          const bs = names.map((nm, i) => {
            const x = el("button", { class: "mini-play", type: "button", style: "margin:3px" }, nm);
            x.addEventListener("click", () => { demoForce = i; bs.forEach((y) => y.classList.toggle("playing", y === x)); });
            return x;
          });
          bs[0].classList.add("playing");
          b.append(el("div", { class: "box" }, [P("미리보기용: 체험할 군을 고르세요", "muted"), el("div", {}, bs)]));
        }
      },
      ready: () => !!R.consent,
      next: () => { if (R.consent === 2) { finishEarly("noconsent"); return "stay"; } },
    }) },
    { id: "elig", render: () => page({
      title: "참여 대상 확인",
      build: (b) => {
        b.append(radio("q1", "Q1.", "만 19세 이상이십니까?", ["예", "아니오"]));
        b.append(radio("q2", "Q2.", "최근 1개월 안에 관악산공원을 방문하신 적이 있습니까?", ["예", "아니오"]));
      },
      ready: () => R.q1 && R.q2,
      next: () => { if (R.q1 === 2 || R.q2 === 2) { finishEarly("ineligible"); return "stay"; } },
    }) },
    { id: "strata", render: () => {
      let warnEl;
      page({
        title: "응답자님에 대해 여쭙겠습니다",
        build: (b) => {
          b.append(radio("q3", "Q3.", "연령대", ["19~29세", "30대", "40대", "50대", "60대", "70세 이상"]));
          b.append(radio("q4", "Q4.", "직업", ["학생", "직장인", "자영업", "주부", "은퇴", "구직 중", "기타"]));
          capMount(b);
          warnEl = P("", "warn"); warnEl.style.display = "none"; b.append(warnEl);
        },
        ready: () => R.q3 && R.q4,
        next: async (btn) => {
          btn.textContent = "잠시만 기다려 주세요…";
          const r = await assign();
          if (r === "captcha") {
            btn.textContent = "다음"; capReset();
            warnEl.textContent = "자동 응답 확인이 끝나지 않았어요. 위 확인 상자가 다시 끝나면 '다음'을 한 번 더 눌러 주세요.";
            warnEl.style.display = "";
            return "stay";
          }
        },
      });
    } },
    { id: "soundcheck", when: isSound, render: () => {
      let pl;
      page({
        title: "소리 확인",
        build: (b) => {
          b.append(P("이어폰을 끼시면 더 잘 들립니다. 아래 ▶를 눌러 소리를 듣고, 편한 크기로 맞춰 주세요."));
          if (q5Attempts === 1) b.append(P("방금 답이 맞지 않았어요. 휴대폰 소리가 켜져 있는지 확인하고 한 번 더 들어 주세요.", "warn"));
          pl = player("audio/test_bell.mp3", "확인용 소리", q5Attempts ? "check2" : "check1", { must: true, onUnlock: () => { qEl.style.display = ""; } });
          b.append(pl);
          const qEl = radio("q5", "Q5.", "방금 들린 소리는 무엇입니까?", ["종소리", "물소리", "박수 소리", "들리지 않았다"]);
          qEl.style.display = "none"; b.append(qEl);
        },
        ready: () => pl.isUnlocked() && R.q5,
        hint: () => (pl.isUnlocked() ? "답을 골라 주세요" : "소리를 끝까지 들어 주세요"),
        next: () => {
          q5Attempts += 1; R.q5_attempts = q5Attempts;
          R["q5_try" + q5Attempts] = R.q5;
          if (R.q5 === 1) { R.q5_pass = 1; return; }
          if (q5Attempts < 2) { delete R.q5; STEPS_BY_ID.soundcheck.render(); return "stay"; }
          R.q5_pass = 0;
        },
      });
    } },
    { id: "visit", render: () => page({
      title: "관악산공원 방문에 대해 여쭙겠습니다",
      build: (b) => {
        b.append(radio("q6", "Q6.", "지난 1년 동안 관악산공원을 얼마나 자주 찾으셨습니까?", ["최근 1개월이 처음", "1년에 1~5번", "한 달에 1~3번", "일주일에 1번 이상"]));
        b.append(radio("q7", "Q7.", "최근 1개월 동안 관악산공원에서 주로 한 활동은 무엇입니까?", ["등산", "산책", "운동", "휴식", "자연 관찰", "기타"]));
        b.append(radio("q8", "Q8.", "집에서 관악산공원까지 편도로 얼마나 걸리십니까?", ["15분 미만", "15~30분", "30분~1시간", "1시간 이상"]));
        b.append(radio("q9", "Q9.", "사시는 곳은 어디입니까?", ["관악구", "동작구", "금천구", "그 외 서울", "경기·인천", "그 외 지역"]));
      },
      ready: () => R.q6 && R.q7 && R.q8 && R.q9,
    }) },
    { id: "blind_intro", when: isSound, render: () => page({
      title: "숲의 소리 세 가지",
      build: (b) => {
        R.blind_order = blindLevels.join("-");
        b.append(P("지금부터 숲에서 녹음한 소리 3개를 들려드립니다. 각각 30초입니다.", "lead"));
        b.append(P("소리마다 끝까지 들으신 뒤 세 가지 질문에 답해 주세요."));
      },
      label: "듣기 시작",
    }) },
    ...[0, 1, 2].map((i) => ({ id: "blind" + (i + 1), when: isSound, render: () => {
      const lv = blindLevels[i]; let pl;
      page({
        title: `${BLIND_NAMES[i]}의 소리 (${i + 1} / 3)`,
        build: (b) => {
          const qs = el("div", { style: "display:none" }, [
            countPick(`q10_${lv}`, "Q10.", "이 소리에서 몇 종류의 새가 들렸습니까?"),
            scale(`q11_${lv}`, "Q11.", "이 숲에 사는 새가 얼마나 다양하다고 느끼십니까?", 7, "전혀 다양하지 않다", "매우 다양하다"),
            scale(`q12_${lv}`, "Q12.", "실제 숲에서 들리는 소리처럼 자연스럽습니까?", 7, "전혀 아니다", "매우 그렇다"),
          ]);
          pl = player(`audio/${lv}.mp3`, BLIND_NAMES[i], `blind_${lv}`, { must: true, onUnlock: () => { qs.style.display = ""; } });
          R[`blind_pos_${lv}`] = i + 1;
          b.append(pl, qs);
        },
        ready: () => pl.isUnlocked() && R[`q10_${lv}`] !== undefined && R[`q11_${lv}`] && R[`q12_${lv}`],
        hint: () => (pl.isUnlocked() ? "세 질문에 모두 답해 주세요" : "소리를 끝까지 들어야 질문이 열려요"),
      });
    } })),
    { id: "scenario", render: () => page({
      title: "봄철 아침의 관악산공원을 떠올려 주세요",
      build: (b) => {
        b.append(el("div", { class: "box" }, [
          P("지금은 봄(4~6월) 아침 시간대에 숲에서 들리는 새가 주로 1종입니다."),
          P("다음은 관악산공원에서 새가 살기 좋은 숲을 만드는 가상의 사업입니다. 실제로 추진 중인 사업은 아니지만, 이런 사업이 실제로 시행된다고 생각하고 답해 주세요."),
          P("사업 내용은 새집 설치, 열매나무 심기, 시민 조류조사입니다."),
          P("사업 방식에 따라 두 가지가 달라집니다."),
          el("ul", { class: "plain" }, [
            el("li", {}, "숲에서 들리는 새의 종류: 지금 1종 → 3종 또는 6종"),
            el("li", {}, "새 서식 보호구역 면적: 지금 그대로 → 10% 또는 25% 확대"),
          ]),
          P("새의 종류가 늘어도 들리는 새소리의 전체 양은 같습니다. 달라지는 것은 어떤 새들이 우는가입니다.", "muted"),
        ]));
        b.append(P("다음 화면에서 새의 종류가 어떻게 달라지는지 하나씩 보여드릴게요."));
      },
    }) },
    ...[0, 1, 2].map((lv) => ({ id: "level" + (lv + 1), render: () => page({
      title: `숲에서 들리는 새의 종류 (${lv + 1} / 3)`,
      build: (b) => {
        const k = D.LEVEL_KEYS[lv];
        const card = el("div", { class: "box levelcard" }, [
          el("div", { class: "big" }, `${D.SPECIES[lv]}종` + (lv === 0 ? " (지금)" : "")),
          birds(D.SPECIES[lv]),
          P(`${D.SPECIES_NAMES[lv]}의 소리가 들립니다.`),
        ]);
        if (isSound()) card.append(miniPlay(k, `level_replay_${k}`, "다시 듣기"));
        b.append(card);
        if (!isSound()) b.append(scale(`q13_${k}`, "Q13.", "이 숲에 사는 새가 얼마나 다양하다고 느끼십니까?", 7, "전혀 다양하지 않다", "매우 다양하다"));
      },
      ready: () => isSound() || !!R[`q13_${D.LEVEL_KEYS[lv]}`],
    }) })),
    { id: "payment", render: () => page({
      title: G.pay === "money" ? "사업 비용은 이렇게 마련합니다" : "사업은 이렇게 진행합니다",
      build: (b) => {
        b.append(el("div", { class: "box" }, payText()));
        b.append(el("div", { class: "box soft" }, [
          P(G.pay === "money"
            ? "실제로 돈을 내지 않는 설문에서는 실제보다 더 많이 내겠다고 답하는 경향이 있습니다. 정말로 매년 이 금액을 내야 한다면 어떻게 할지 생각하며 골라 주세요."
            : "실제로 시간을 쓰지 않는 설문에서는 실제보다 더 많이 참여하겠다고 답하는 경향이 있습니다. 정말로 매년 이 시간을 써야 한다면 어떻게 할지 생각하며 골라 주세요."),
          P("다음 6개 화면에서 1안, 2안, 지금 그대로 중 가장 마음에 드는 것을 골라 주세요. 정답은 없습니다."),
        ]));
      },
      label: "선택 시작",
    }) },
    ...[0, 1, 2, 3, 4, 5].map((pos) => ({ id: "card" + (pos + 1), render: () => {
      const n = cardOrder[pos];                      // 설계상 카드 번호
      const card = D.BLOCKS[G.block][n - 1];
      const swap = rnd(2) === 1;                     // A·B 좌우 무작위
      const left = swap ? "B" : "A", right = swap ? "A" : "B";
      const k = `card${n}`;
      R[`${k}_pos`] = pos + 1; R[`${k}_swap`] = swap ? 1 : 0;
      delete R[`${k}_choice`];
      page({
        title: `선택 ${pos + 1} / 6`,
        build: (b) => {
          b.append(P("세 가지 중 가장 마음에 드는 것을 골라 주세요.", "muted"));
          const alt = { A: card.A, B: card.B, SQ: [0, 0, null] };
          const cols = [["왼쪽 안", left], ["오른쪽 안", right], ["지금 그대로", "SQ"]];
          const head = el("tr", {}, cols.map(([t, id]) => el("th", { class: id === "SQ" ? "sq" : "" }, id === "SQ" ? t : (id === left ? "1안" : "2안"))));
          const row = (label, cellFn) => [
            el("tr", {}, el("td", { class: "rowlabel", colspan: "3" }, label)),
            el("tr", {}, cols.map(([, id]) => el("td", { class: id === "SQ" ? "sq" : "" }, cellFn(alt[id], id)))),
          ];
          const tbl = el("table", { class: "choice" }, [
            el("thead", {}, head),
            el("tbody", {}, [
              ...row("숲에서 들리는 새의 종류", (a) => {
                const lv = a[0];
                const kids = [el("div", { class: "val" }, D.SPECIES[lv] + "종"), birds(D.SPECIES[lv])];
                if (isSound()) kids.push(miniPlay(D.LEVEL_KEYS[lv], `${k}_replays`, "듣기"));
                return kids;
              }),
              ...row("새 서식 보호구역 면적", (a) => [
                el("div", { class: "val" }, D.AREA[a[1]]),
                el("div", { class: "areabar" }, el("i", { style: `width:${Math.round(100 * (100 + D.AREA_PCT[a[1]]) / 125)}%` })),
              ]),
              ...row(payRow(), (a) => el("div", { class: "val" }, a[2] === null ? (G.pay === "money" ? "0원" : "0시간") : payLabel(a[2]))),
            ]),
          ]);
          b.append(tbl);
          const labels = { [left]: "1안", [right]: "2안", SQ: "지금 그대로" };
          const btns = [left, right, "SQ"].map((id) => {
            const bt = el("button", { class: "opt", type: "button", "aria-pressed": "false" }, labels[id]);
            bt.addEventListener("click", () => { R[`${k}_choice`] = id; btns.forEach((x) => x.setAttribute("aria-pressed", x === bt ? "true" : "false")); refresh(); });
            return bt;
          });
          b.append(el("div", { class: "pick" }, btns));
        },
        ready: () => !!R[`${k}_choice`],
        hint: "하나를 골라 주세요",
      });
    } })),
    { id: "post1", render: () => page({
      title: "방금 하신 선택에 대해",
      build: (b) => {
        b.append(scale("q20", "Q20.", "방금 고른 선택에 얼마나 확신하십니까?", 5, "전혀 확신하지 않는다", "매우 확신한다"));
        b.append(scale("q21", "Q21.", "이런 가상의 사업이 실제로 시행된다면, 계획대로 운영될 수 있다고 생각하십니까?", 5, "전혀 아니다", "매우 그렇다"));
        b.append(scale("q22", "Q22.", G.pay === "money"
          ? "카드를 고를 때, 실제로 그 금액을 낸다고 생각하고 고르셨습니까?"
          : "카드를 고를 때, 실제로 그 시간을 쓴다고 생각하고 고르셨습니까?", 5, "전혀 아니다", "매우 그렇다"));
      },
      ready: () => R.q20 && R.q21 && R.q22,
    }) },
    { id: "post2", render: () => page({
      title: "방금 하신 선택에 대해",
      build: (b) => b.append(checks("q23", "Q23.", "고를 때 고려하지 않은 항목이 있습니까? (모두 골라 주세요)", ["새의 종류", "보호구역 면적", G.pay === "money" ? "금액" : "시간", "모두 고려했다"], true)),
      ready: () => !!R.q23,
    }) },
    { id: "q24", when: () => [1, 2, 3, 4, 5, 6].every((n) => R[`card${n}_choice`] === "SQ"), render: () => page({
      title: "한 가지만 더 여쭙겠습니다",
      build: (b) => {
        R.all_sq = 1;
        b.append(radio("q24", "Q24.", "여섯 번 모두 '지금 그대로'를 고르셨습니다. 그 이유는 무엇입니까?", [
          "새의 종류나 보호구역이 늘어날 필요가 없다",
          G.pay === "money" ? "금액이 부담된다" : "시간이 부담된다",
          "이런 사업은 정부나 구청이 해야 한다",
          G.pay === "money" ? "기금이 제대로 운영될지 믿을 수 없다" : "봉사단이 제대로 운영될지 믿을 수 없다",
          "설명이 이해되지 않았다",
          "기타",
        ]));
      },
      ready: () => !!R.q24,
    }) },
    { id: "q24b", render: () => page({
      title: "최대 얼마까지?",
      build: (b) => {
        b.append(P("새가 6종 들리고 보호구역이 25% 넓어지는 사업이라면,"));
        b.append(G.pay === "money"
          ? numberQ("q24b", "Q24-2.", "1년에 최대 얼마까지 내시겠습니까? (0도 됩니다)", "원", 10000000)
          : numberQ("q24b", "Q24-2.", "1년에 최대 몇 시간까지 참여하시겠습니까? (0도 됩니다)", "시간", 1000));
      },
      ready: () => R.q24b !== undefined,
      hint: "숫자를 입력해 주세요",
    }) },
    { id: "bg1", render: () => {
      let q26El;
      page({
        title: "마지막으로 몇 가지만 여쭙겠습니다",
        build: (b) => {
          b.append(radio("q25", "Q25.", "지난 1년 동안 자원봉사를 얼마나 하셨습니까?", ["없음", "1~10시간", "11~50시간", "50시간 초과"], (v) => {
            q26El.style.display = v > 1 ? "" : "none"; if (v === 1) delete R.q26;
          }));
          q26El = radio("q26", "Q26.", "자원봉사를 한 가장 큰 이유는 무엇입니까?", ["보람", "사람들과의 교류", "경력·봉사시간 인증", "여가 활동", "기타"]);
          q26El.style.display = "none"; b.append(q26El);
        },
        ready: () => R.q25 && (R.q25 === 1 || R.q26),
      });
    } },
    { id: "bg2", render: () => page({
      title: "자연과 새에 대해",
      build: (b) => {
        // Q27 자연 포함 척도(INS, Schultz 2002)를 고친 판.
        // 1번은 두 원이 떨어져 있고, 2~6번은 같은 간격으로 겹침이 커지며, 7번은 '나'가 '자연' 안에 들어 있다(예비 응답자 의견 반영).
        const opts = [];
        const pick = (v, bt) => { R.q27 = v; opts.forEach((x) => x.setAttribute("aria-pressed", x === bt ? "true" : "false")); refresh(); };
        const mk = (v, svg, label, aria) => {
          const bt = el("button", { class: "opt", type: "button", "aria-pressed": "false", "aria-label": aria, html: svg + `<span>${label}</span>` });
          bt.addEventListener("click", () => pick(v, bt));
          opts.push(bt); return bt;
        };
        const S = "#2f6f4f", F = "rgba(47,111,79,.22)";
        const me = (cx, cy, r) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#fff" fill-opacity=".35" stroke="${S}" stroke-width="2.2"/>`;
        const nat = (cx, cy, r) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${F}" stroke="${S}" stroke-width="2.2"/>`;
        const legend = el("div", { class: "ins-legend", html:
          `<span><svg viewBox="0 0 20 20" aria-hidden="true">${me(10, 10, 7)}</svg>나</span>` +
          `<span><svg viewBox="0 0 20 20" aria-hidden="true">${nat(10, 10, 7)}</svg>자연</span>` });
        const box = el("div", { class: "ins" });
        const DIST = [40, 30, 24, 18, 12, 6];                   // 1~6번: 두 원 중심 사이 거리(반지름 16). 1번만 떨어져 있음
        for (let v = 1; v <= 7; v++) {
          const svg = v < 7
            ? `<svg viewBox="10 2 80 40" aria-hidden="true">${nat(50 + DIST[v - 1] / 2, 22, 16)}${me(50 - DIST[v - 1] / 2, 22, 16)}</svg>`
            : `<svg viewBox="10 2 80 40" aria-hidden="true">${nat(50, 22, 18)}${me(50, 22, 8)}</svg>`;
          const sub = v === 1 ? "<small>떨어져 있음</small>" : v === 7 ? "<small>자연 안의 나</small>" : "<small>&nbsp;</small>";
          box.append(mk(v, svg, `${v}${sub}`, v === 1 ? "1번, 떨어져 있음" : v === 7 ? "7번, 자연 안에 내가 들어 있음" : `${v}번`));
        }
        const wrapEl = el("div", {}, [legend, box]);
        b.append(qwrap("Q27.", "자연과 나의 관계를 가장 잘 나타내는 그림을 하나 골라 주세요.", wrapEl));
        b.append(radio("q28", "Q28.", "소리만 듣고 구분할 수 있는 새는 몇 종입니까?", ["없음", "1~2종", "3~5종", "6종 이상"]));
      },
      ready: () => R.q27 && R.q28,
    }) },
    { id: "bg3", render: () => page({
      title: "응답자님에 대해",
      build: (b) => {
        b.append(radio("q29", "Q29.", "성별", ["남성", "여성", "응답하지 않음"]));
        b.append(radio("q30", "Q30.", "함께 사는 가구원은 본인을 포함해 몇 명입니까?", ["1명", "2명", "3명", "4명 이상"]));
        b.append(radio("q31", "Q31.", "월평균 가구소득", ["200만 원 미만", "200~400만 원", "400~600만 원", "600~800만 원", "800만 원 이상", "응답하지 않음"]));
        b.append(scale("q32", "Q32.", "설문에 응답하는 동안 얼마나 추우셨습니까?", 5, "전혀 춥지 않았다", "매우 추웠다"));
      },
      ready: () => R.q29 && R.q30 && R.q31 && R.q32,
      label: "응답 제출",
      next: async (btn) => { btn.textContent = "제출하는 중…"; R.status = "complete"; R.submit_result = await submit(); if (!DEMO) markDone(); },
    }) },
    { id: "done", render: () => showDone() },
  ];
  const STEPS_BY_ID = Object.fromEntries(STEPS.map((s) => [s.id, s]));

  // ---------------------------------------------------------------- 진행
  let idx = -1;
  function active(s) { return !s.when || (G ? s.when() : s.id !== "soundcheck" && !s.id.startsWith("blind")); }
  function advance() {
    if (idx >= 0) { const id = STEPS[idx].id; R["t_" + id] = Math.round(((R["t_" + id] || 0) + nowS() - stepStart) * 10) / 10; }
    do { idx += 1; } while (idx < STEPS.length && !active(STEPS[idx]));
    stepStart = nowS();
    const act = STEPS.filter(active);
    bar.style.width = Math.round((100 * act.indexOf(STEPS[idx])) / (act.length - 1)) + "%";
    STEPS[idx].render();
  }

  function showDone() {
    stopAudio();
    bar.style.width = "100%";
    app.innerHTML = "";
    const res = R.submit_result;
    const kids = [
      el("h1", {}, "설문이 끝났습니다. 감사합니다!"),
    ];
    if (res === "queued") {
      const retry = el("button", { class: "next", type: "button" }, "다시 보내기");
      const msg = P("인터넷 연결이 불안정해 응답을 휴대폰에 보관해 두었어요. 아래 버튼을 누르거나, 나중에 이 주소를 다시 열면 자동으로 보내집니다.", "warn");
      retry.addEventListener("click", async () => { retry.textContent = "보내는 중…"; const ok = await flushPending(); msg.textContent = ok ? "저장되었습니다 ✓" : "아직 보내지 못했어요. 잠시 뒤 다시 눌러 주세요."; retry.textContent = "다시 보내기"; });
      kids.push(msg, retry);
    } else if (res === "saved") kids.push(P("응답이 저장되었습니다 ✓", "muted"));
    kids.push(lotteryBox());
    if (DEMO) {
      kids.push(el("div", { class: "badge" }, "미리보기 모드: 실제로는 아래 내용이 구글 시트에 한 줄로 저장됩니다"));
      kids.push(el("div", { class: "debug" }, JSON.stringify(R, null, 1)));
    }
    app.append(...kids);
    window.onbeforeunload = null;
  }

  /** 기프티콘 신청 (2026-12-02부터 전원 지급, 선착순). 서버에는 action: "lottery"로 보내 lottery 시트에 저장한다
   *  (12-02b) 응답 번호를 같이 보내, 서버가 끝까지 제출된 응답인지와 한 번만 신청하는지 확인한다.
   *  응답 번호는 lottery 시트에 저장되지 않는다. */
  function lotteryBox() {
    const box = el("div", { class: "box lottery" });
    const msg = P("", "muted");
    const agree = el("input", { type: "checkbox", id: "lot-agree" });
    const phone = el("input", { type: "tel", inputmode: "numeric", autocomplete: "tel", placeholder: "010-0000-0000", class: "phone", "aria-label": "휴대폰 번호" });
    const send = el("button", { class: "next", type: "button" }, "신청하기");
    const row = (k, v) => el("tr", {}, [el("th", {}, k), el("td", {}, v)]);
    box.append(
      el("h2", {}, "☕ 커피 기프티콘 받기 (선택)"),
      P(`설문을 끝까지 마치신 분께 ${LOT.PRIZE}을 ${LOT.WHEN}에 문자로 보내 드립니다. 신청하신 순서대로 ${LOT.LIMIT}명까지 드립니다. 신청하지 않으셔도 응답은 그대로 저장됩니다.`),
      el("table", { class: "privacy" }, [
        row("수집 목적", "기프티콘 발송"),
        row("수집 항목", "휴대폰 번호"),
        row("보유 기간", LOT.KEEP),
        row("동의 거부", "동의하지 않으실 수 있으며, 이 경우 기프티콘만 받으실 수 없습니다"),
      ]),
      P("휴대폰 번호는 설문 응답과 따로 보관되어, 누가 어떤 응답을 했는지 연결되지 않습니다. 한 번호로 한 번만 신청할 수 있습니다. 자동·중복 응답으로 확인되면 보내 드리지 않습니다.", "muted"),
      el("label", { class: "agree", for: "lot-agree" }, [agree, " 위 개인정보 수집·이용에 동의합니다"]),
      phone, send, msg);
    send.addEventListener("click", async () => {
      const d = phone.value.replace(/[^0-9]/g, "");
      if (!agree.checked) { msg.className = "warn"; msg.textContent = "개인정보 수집·이용에 동의해 주셔야 신청할 수 있어요."; return; }
      if (!/^01[016789][0-9]{7,8}$/.test(d)) { msg.className = "warn"; msg.textContent = "휴대폰 번호를 다시 확인해 주세요. (예: 010-1234-5678)"; return; }
      send.disabled = true; send.textContent = "보내는 중…";
      let r = null;
      if (DEMO) r = { ok: true, demo: true };
      else {
        await flushPending();          // 응답이 아직 기기에 보관되어 있으면 먼저 보낸다
        try { r = await post({ action: "lottery", phone: d, src: R.src, resp_id: R.resp_id }); } catch (e) { r = null; }
      }
      const fail = (text) => { msg.className = "warn"; msg.textContent = text; send.textContent = "신청하기"; send.disabled = false; };
      if (r && r.ok && r.duplicate) { fail("이미 신청된 번호입니다. 한 번호로 한 번만 신청할 수 있어요."); return; }
      if (r && r.ok) { box.replaceChildren(el("h2", {}, "신청되었습니다 ✓"), P(`${LOT.WHEN}에 문자로 기프티콘을 보내 드립니다(선착순 ${LOT.LIMIT}명). 참여해 주셔서 감사합니다!${r.demo ? " (미리보기 모드: 실제로 저장되지 않음)" : ""}`)); return; }
      if (r && r.error === "claimed") {
        box.replaceChildren(el("h2", {}, "이미 신청하셨습니다"), P("이 응답으로는 이미 기프티콘을 신청하셨어요. 참여해 주셔서 감사합니다!"));
        return;
      }
      if (r && r.error === "not_complete") { fail("응답이 아직 서버에 저장되지 않았어요. 위의 '다시 보내기'를 먼저 누르신 뒤 다시 신청해 주세요."); return; }
      fail(r && r.error === "bad_phone" ? "휴대폰 번호를 다시 확인해 주세요." : "전송하지 못했어요. 잠시 뒤 다시 눌러 주세요.");
    });
    return box;
  }

  function showAlreadyDone() {
    bar.style.width = "100%"; app.innerHTML = "";
    app.append(el("h1", {}, "이미 참여하셨습니다"),
      P("이 휴대폰으로는 이미 설문에 응답하셨어요. 한 분당 한 번만 참여할 수 있습니다. 참여해 주셔서 감사합니다."));
  }

  function finishEarly(reason) {
    R.status = reason;
    const msg = reason === "noconsent" ? "참여하지 않기로 하셨습니다. 시간 내 주셔서 감사합니다." : "죄송합니다. 이번 설문은 만 19세 이상, 최근 1개월 안에 관악산공원을 방문하신 분을 대상으로 합니다. 감사합니다.";
    stopAudio(); app.innerHTML = ""; bar.style.width = "100%";
    app.append(el("h1", {}, "감사합니다"), P(msg));
    window.onbeforeunload = null;
    submit();   // 참여율 계산을 위해 짧은 기록도 남긴다
  }

  window.onbeforeunload = (e) => { if (R.status === "in_progress" && idx > 0) { e.preventDefault(); e.returnValue = ""; } };
  window.__survey = { R, get G() { return G; }, get step() { return STEPS[idx] ? STEPS[idx].id : "done"; } };   // 시험용
  flushPending();      // 지난번에 못 보낸 응답이 있으면 먼저 보낸다
  if (!DEMO && alreadyDone() && !params.get("again")) showAlreadyDone();
  else advance();
})();
