// 単語と記録はすべて、この端末の localStorage に保存する。外へは送らない。
//
// ユーザーごとに単語帳と記録を分けて持つ。最初のユーザー（複数ユーザーにする前からの記録）は
// 前と同じ "eitango-v1" に、あとから足したユーザーは "eitango-v1:<id>" に保存する。
// ユーザーの一覧と今のユーザーは USERS_KEY に置く。
const FIRST_USER = "u1";
const USERS_KEY = "eitango-users";

function storeKeyFor(id) {
  return id === FIRST_USER ? "eitango-v1" : `eitango-v1:${id}`;
}

// ユーザーごとのテーマの色。まちがって別の人の記録で勉強しないよう、画面全体の色で区別する。
// どれも白い文字が読める濃さにしてある（コントラスト比 5 以上）
const THEMES = [
  { key: "blue", name: "青", primary: "#2b5fab", dark: "#1f4a8a", soft: "#e8f0fb", mid: "#9db8e2", bg: "#f3f6fb" },
  { key: "pink", name: "ピンク", primary: "#b8336e", dark: "#8f2554", soft: "#fbe8f1", mid: "#e2a3bf", bg: "#fbf3f7" },
  { key: "green", name: "緑", primary: "#277445", dark: "#1c5733", soft: "#e5f3ea", mid: "#9fcdb0", bg: "#f2f8f4" },
  { key: "orange", name: "オレンジ", primary: "#b4501a", dark: "#8a3c12", soft: "#fbeee5", mid: "#e3b394", bg: "#fbf5f0" },
  { key: "purple", name: "むらさき", primary: "#6a46b0", dark: "#50338c", soft: "#efe9fa", mid: "#bba6e0", bg: "#f6f3fb" },
  { key: "teal", name: "青緑", primary: "#1b6f80", dark: "#14535f", soft: "#e3f2f5", mid: "#9cc9d3", bg: "#f1f7f9" },
];

function themeOf(user) {
  return THEMES.find((t) => t.key === (user && user.color)) || THEMES[0];
}

// 色が決まっていないユーザーに、ほかの人が使っていない色をあてる（最初のユーザーは前と同じ青）
function nextColor(list) {
  const used = new Set(list.map((u) => u.color).filter(Boolean));
  return (THEMES.find((t) => !used.has(t.key)) || THEMES[list.length % THEMES.length]).key;
}

function fillColors(data) {
  for (const u of data.list) if (!u.color) u.color = nextColor(data.list);
  return data;
}

function readUsers() {
  try {
    const data = JSON.parse(localStorage.getItem(USERS_KEY));
    if (data && Array.isArray(data.list) && data.list.length) {
      if (!data.list.some((u) => u.id === data.current)) data.current = data.list[0].id;
      return fillColors(data);
    }
  } catch (e) {
    // 読めなければ最初のユーザーだけにする
  }
  return null;
}

function defaultUsers() {
  return { list: [{ id: FIRST_USER, name: "ユーザー1", color: THEMES[0].key }], current: FIRST_USER, rev: 0 };
}

let users = readUsers() || defaultUsers();
let STORE_KEY = storeKeyFor(users.current);

function saveUsers() {
  users.rev = (users.rev || 0) + 1;
  const json = JSON.stringify(users);
  try {
    localStorage.setItem(USERS_KEY, json);
  } catch (e) {
    alert("保存できませんでした。端末の空き容量やブラウザの設定を確かめてください。");
  }
  idbPut(USERS_KEY, json).catch(() => {});
}

function currentUser() {
  return users.list.find((u) => u.id === users.current);
}

// 今のユーザーを切りかえて、そのユーザーの単語帳と記録を読みこむ
function switchUser(id) {
  if (!users.list.some((u) => u.id === id)) return;
  users.current = id;
  saveUsers();
  STORE_KEY = storeKeyFor(id);
  db = loadDB();
}

function addUser(name) {
  const id = "u" + newId();
  users.list.push({ id, name, color: nextColor(users.list) });
  saveUsers();
  return id;
}

function setUserColor(id, color) {
  const u = users.list.find((x) => x.id === id);
  if (!u || !THEMES.some((t) => t.key === color)) return;
  u.color = color;
  saveUsers();
}

function renameUser(id, name) {
  const u = users.list.find((x) => x.id === id);
  if (!u) return;
  u.name = name;
  saveUsers();
}

// 今のユーザー以外を消す。そのユーザーの単語帳と記録（控えも）を消す
function deleteUser(id) {
  if (id === users.current || !users.list.some((u) => u.id === id)) return;
  users.list = users.list.filter((u) => u.id !== id);
  saveUsers();
  localStorage.removeItem(storeKeyFor(id));
  idbRequest("readwrite", (store) => store.delete(storeKeyFor(id))).catch(() => {});
}
const TYPE_LABEL = { word: "単語", idiom: "熟語" };
// 学年。1〜3 は中学の学年、ELEMENTARY は小学校で習う単語、0 は学年なし
const ELEMENTARY = -1;
const GRADES = [ELEMENTARY, 1, 2, 3];

const DEFAULT_SETTINGS = {
  autoSpeak: true, // カードを出したときに読み上げる
  rate: 0.9, // 読み上げの速さ
  voiceURI: "", // 空なら端末のアメリカ英語の声を選ぶ
  newPerDay: 10, // 1日に新しく覚える数
  appKeyboard: true, // 答えはアプリの中のキーボードで書く（端末のキーボードを出さない）
  sfx: true, // 正解・不正解の効果音
  gradeFilter: 0, // 出題する学年。0 はすべて
};

// 動作確認用の自作サンプル。市販の単語帳からは取っていない。
// [英語, 日本語訳, 種類, 例文, 例文の訳, 学年]
const SAMPLE_WORDS = [
  ["apple", "りんご", "word", "I eat an apple every morning.", "私は毎朝りんごを食べます。", 1],
  ["library", "図書館", "word", "She studies at the library after school.", "彼女は放課後、図書館で勉強します。", 1],
  ["borrow", "借りる", "word", "Can I borrow your pen?", "あなたのペンを借りてもいいですか。", 2],
  ["important", "大切な、重要な", "word", "It is important to sleep well.", "よく眠ることは大切です。", 2],
  ["weather", "天気", "word", "The weather is nice today.", "今日は天気がいいです。", 1],
  ["look for", "～を探す", "idiom", "I am looking for my key.", "私は鍵を探しています。", 1],
  ["take care of", "～の世話をする", "idiom", "He takes care of his little sister.", "彼は妹の世話をしています。", 2],
  ["be good at", "～が得意だ", "idiom", "My brother is good at soccer.", "私の兄はサッカーが得意です。", 1],
  ["a lot of", "たくさんの", "idiom", "There are a lot of books in my room.", "私の部屋にはたくさんの本があります。", 1],
  ["get up", "起きる", "idiom", "I get up at six every day.", "私は毎日6時に起きます。", 1],
];

let db = loadDB();

// 「今日」が切りかわる時刻。夜12時をすぎて勉強しても、朝4時までは前の日の分として数える
// （夜おそくの勉強が次の日に入って、前の日が空になり連続日数が切れてしまわないように）
const DAY_START_HOUR = 4;

// 日付を YYYY-MM-DD にする（端末の時計で）
function dateStr(d) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// 学習の記録に使う「今日」の日付。朝4時までは前の日
function todayStr(d = new Date()) {
  return dateStr(new Date(d.getTime() - DAY_START_HOUR * 60 * 60 * 1000));
}

function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function makeWord(en, ja, type, example, exampleJa, grade) {
  return {
    id: newId(),
    en: storeEn(en),
    ja: ja.trim(),
    type: type === "idiom" ? "idiom" : "word",
    example: (example || "").trim(),
    exampleJa: (exampleJa || "").trim(), // 例文の訳
    grade: GRADES.includes(grade) ? grade : 0, // 学年（GRADES のどれか）。0 は学年なし
    createdAt: Date.now(),
    // 学習の進み具合（srs.js）。due が null のあいだは未学習
    level: 0,
    due: null,
    reps: 0,
    lapses: 0,
    lastDay: null,
  };
}

function freshDB() {
  return {
    version: 1,
    settings: { ...DEFAULT_SETTINGS },
    log: {}, // 日付ごとの学習数 { "2026-10-22": { count, newCount, correct, wrong } }
    words: SAMPLE_WORDS.map((s) => makeWord(...s)),
  };
}

function readStored() {
  try {
    const data = JSON.parse(localStorage.getItem(STORE_KEY));
    return data && Array.isArray(data.words) ? normalizeDB(data) : null;
  } catch (e) {
    return null;
  }
}

function loadDB() {
  return readStored() || normalizeDB(freshDB());
}

function normalizeDB(data) {
  // あとから増えた設定項目は初期値でうめる
  data.settings = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };
  if (!data.log || typeof data.log !== "object") data.log = {};
  // 例文の訳と学年はあとから増えた項目。前から入っているサンプルにはうめる
  for (const w of data.words) {
    const sample = SAMPLE_WORDS.find((s) => s[0] === w.en);
    if (w.exampleJa === undefined) w.exampleJa = sample && sample[3] === w.example ? sample[4] : "";
    if (w.grade === undefined) w.grade = sample ? sample[5] : 0;
  }
  return data;
}

// 2か所で開いていて、読みこんだあとに別の画面が保存していたときは、上書きせずに合わせる。
// 単語は答えた回数が多いほう、日ごとの記録は数の大きいほうを残す。
// （別の画面で増えた単語も残す。そのかわり、ここで消した単語が別の画面から戻ることはある）
function mergeDB(stored, mine) {
  const theirs = new Map(stored.words.map((w) => [w.id, w]));
  const words = mine.words.map((w) => {
    const s = theirs.get(w.id);
    theirs.delete(w.id);
    return s && (s.reps || 0) > (w.reps || 0) ? s : w;
  });
  words.push(...theirs.values());
  const log = { ...stored.log };
  for (const [day, v] of Object.entries(mine.log)) {
    const s = log[day];
    log[day] = s
      ? Object.fromEntries(Object.keys({ ...s, ...v }).map((k) => [k, Math.max(s[k] || 0, v[k] || 0)]))
      : v;
  }
  return { ...mine, words, log };
}

// 保存のたびに rev を1つ増やす。読みこんだときの rev と今の保存の rev がちがえば、
// そのあいだに別の画面が保存している
function saveDB() {
  try {
    const stored = readStored();
    if (stored && (stored.rev || 0) !== (db.rev || 0)) db = mergeDB(stored, db);
    db.rev = Math.max(db.rev || 0, (stored && stored.rev) || 0) + 1;
    db.savedAt = Date.now();
    const json = JSON.stringify(db);
    localStorage.setItem(STORE_KEY, json);
    idbPut(STORE_KEY, json).catch(() => {});
  } catch (e) {
    alert("保存できませんでした。端末の空き容量やブラウザの設定を確かめてください。");
  }
}

// ---------------------------------------------------------------
// 控えの保存先（IndexedDB）
// iPhone のホーム画面アプリでは、localStorage が前の状態にもどったり消えたりすることが
// あるという報告がある。同じ記録を IndexedDB にも書いておき、開いたときに新しいほうを使う。
// ---------------------------------------------------------------
const IDB_NAME = "eitango";
const IDB_STORE = "kv";

function idbRequest(mode, run) {
  return new Promise((ok, ng) => {
    if (!window.indexedDB) return ng(new Error("no indexedDB"));
    const open = indexedDB.open(IDB_NAME, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(IDB_STORE);
    open.onerror = () => ng(open.error);
    open.onsuccess = () => {
      const idb = open.result;
      const tx = idb.transaction(IDB_STORE, mode);
      const req = run(tx.objectStore(IDB_STORE));
      tx.oncomplete = () => {
        idb.close();
        ok(req.result);
      };
      tx.onerror = tx.onabort = () => {
        idb.close();
        ng(tx.error);
      };
    };
  });
}

function idbPut(key, json) {
  return idbRequest("readwrite", (store) => store.put(json, key));
}

function idbGet(key) {
  return idbRequest("readonly", (store) => store.get(key));
}

// 開いたときに1回だけ呼ぶ。端末に記録を消さないよう頼み（ホーム画面アプリでは毎回頼む必要がある）、
// 控えのほうが新しければ控えからもどす。何が起きたかは db.diag に残し、バックアップで見られるようにする。
// もどしたら true を返す。
async function checkStorage() {
  let persisted = null;
  try {
    if (navigator.storage && navigator.storage.persist) persisted = await navigator.storage.persist();
  } catch (e) {
    persisted = null;
  }
  // ユーザーの一覧も、控えのほうが新しければもどす（今のユーザーが変わればその記録を読みこむ）
  let usersRestored = false;
  try {
    const saved = JSON.parse((await idbGet(USERS_KEY)) || "null");
    const lsUsers = readUsers();
    if (saved && Array.isArray(saved.list) && saved.list.length && (!lsUsers || (saved.rev || 0) > (lsUsers.rev || 0))) {
      users = fillColors(saved);
      if (!users.list.some((u) => u.id === users.current)) users.current = users.list[0].id;
      localStorage.setItem(USERS_KEY, JSON.stringify(users));
      if (storeKeyFor(users.current) !== STORE_KEY) {
        STORE_KEY = storeKeyFor(users.current);
        db = loadDB();
      }
      usersRestored = true;
    }
  } catch (e) {
    usersRestored = false;
  }
  let backup = null;
  try {
    const json = await idbGet(STORE_KEY);
    if (json) {
      const data = JSON.parse(json);
      if (data && Array.isArray(data.words)) backup = normalizeDB(data);
    }
  } catch (e) {
    backup = null;
  }
  const stored = readStored();
  const lsRev = stored ? stored.rev || 0 : null;
  const idbRev = backup ? backup.rev || 0 : null;
  const restored = !!backup && (lsRev === null || idbRev > lsRev);
  if (restored) {
    // localStorage が空なら控えをそのまま、古くなっていたら控えを主にして合わせる
    db = stored ? mergeDB(stored, backup) : backup;
    db.rev = Math.max(idbRev, lsRev || 0);
  }
  db.diag = [...(db.diag || []), { at: Date.now(), ls: lsRev, idb: idbRev, persisted, restored, usersRestored }].slice(-30);
  saveDB();
  // ユーザーの一覧に控えがなければ書いておく
  if (!(await idbGet(USERS_KEY).catch(() => null))) idbPut(USERS_KEY, JSON.stringify(users)).catch(() => {});
  return restored || usersRestored;
}

// 「1年」「中1」「1」などを 1 に、「小学生」「小学校」を ELEMENTARY に。読めなければ 0（学年なし）
function parseGrade(s) {
  const t = String(s ?? "").normalize("NFKC");
  if (t.includes("小")) return ELEMENTARY;
  const m = t.match(/[123]/);
  return m ? Number(m[0]) : 0;
}

function gradeLabel(g) {
  if (g === ELEMENTARY) return "小学生";
  return g ? `${g}年` : "";
}

// 熟語の頭の be は be動詞（am / is / are …）のこと。
// 保存と読み上げは "be good at" のまま、画面では "be動詞 good at" と書く。
// "(be) afraid of" や "a / b" の2つめの頭の be も同じ。
const BE_VERB_RE = /(^|\/\s*)(\(?)be(\)?)(?=\s)/gi;

function displayEn(en) {
  return en.replace(BE_VERB_RE, "$1$2be動詞$3");
}

// 入力や CSV に「be動詞」と書かれていたら be にもどして保存する
function storeEn(s) {
  return s.replace(/be\s*動詞/gi, "be").trim();
}

// 英語の見出しをくらべるときの形。大文字小文字や空白の差は同じものとみなす。
function normEn(s) {
  return storeEn(s).toLowerCase().replace(/\s+/g, " ");
}

function findWordByEn(en, exceptId) {
  const key = normEn(en);
  return db.words.find((w) => w.id !== exceptId && normEn(w.en) === key) || null;
}
