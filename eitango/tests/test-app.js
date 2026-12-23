// 画面を通して、登録・CSV・3つの出題・間隔反復・記録・オフラインを一周する。
//
//   cd eitango && python3 -m http.server 8822 &
//   cd tests && node test-app.js
const { chromium } = require("playwright");
const fs = require("fs");
const os = require("os");
const path = require("path");

const URL = "http://localhost:8822/index.html";
let failed = 0;
// 記録を全部消して、はじめて開いたときの状態にする（localStorage と控えの IndexedDB の両方）
async function resetStorage(page) {
  await page.evaluate(async () => {
    await storageReady;
    localStorage.clear();
    await new Promise((r) => {
      const q = indexedDB.deleteDatabase("eitango");
      q.onsuccess = q.onerror = q.onblocked = r;
    });
  });
}

function check(name, ok, detail) {
  console.log(`${ok ? "ok  " : "NG  "} ${name}${ok || detail === undefined ? "" : "  → " + detail}`);
  if (!ok) failed++;
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eitango-"));
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
  const p = await ctx.newPage();
  const errs = [];
  p.on("pageerror", (e) => errs.push(e.message));
  p.on("console", (m) => { if (m.type() === "error") errs.push(m.text()); });
  const dialogs = [];
  p.on("dialog", (d) => { dialogs.push(d.message()); d.accept(); });

  await p.goto(URL);
  await resetStorage(p);
  await p.reload();
  const en = () => p.evaluate(() => currentWord().en);
  // アプリのキーボードのキーを1つずつ押して書く
  async function tapKeys(text) {
    for (const c of text) await p.click(`.kb-key[data-key="${c === " " ? "space" : c}"]`);
  }

  // --- 採点 ---
  const grading = await p.evaluate(() => [
    isCorrectAnswer("Look  For.", "look for"),
    isCorrectAnswer("ｌｏｏｋ　ｆｏｒ", "look for"),
    isCorrectAnswer("dont", "don't"),
    isCorrectAnswer("don’t", "don't"),
    isCorrectAnswer("colour", "color / colour"),
    isCorrectAnswer("afraid of", "(be) afraid of"),
    isCorrectAnswer("be afraid of", "(be) afraid of"),
    isCorrectAnswer("", "apple"),
  ]);
  const be = await p.evaluate(() => [
    displayEn("be good at"),
    displayEn("(be) afraid of"),
    displayEn("be good at / be poor at"),
    displayEn("because of"),
    displayEn("let it be"),
    storeEn("be動詞 good at"),
    isCorrectAnswer("be good at", "be good at"),
    isCorrectAnswer("be動詞 good at", "be good at"),
    isCorrectAnswer("is good at", "be good at"),
    isCorrectAnswer("good at", "be good at"),
    hintFor("be good at"),
  ]);
  check("be動詞の表記", JSON.stringify(be) === JSON.stringify([
    "be動詞 good at", "(be動詞) afraid of", "be動詞 good at / be動詞 poor at", "because of", "let it be",
    "be good at", true, true, true, false, "be動詞　 g _ _ _　 a _",
  ]), JSON.stringify(be));
  check("採点のゆれ", JSON.stringify(grading) === JSON.stringify([true, true, false, true, true, true, true, false]), grading);

  // --- 単語の追加・編集・削除 ---
  check("サンプル10語", (await p.textContent("#home-total")) === "10");
  await p.click('.tab[data-view="words"]');
  await p.click("#words-add");
  await p.fill("#edit-en", "make friends");
  await p.fill("#edit-ja", "友だちになる");
  check("スペース入りは熟語になる", await p.evaluate(() => editType === "idiom"));
  await p.click('#edit-form button[type="submit"]');
  await p.fill("#edit-en", "be動詞 fond of");
  await p.fill("#edit-ja", "～が好きだ");
  await p.click('#edit-form button[type="submit"]');
  check("be動詞と入力しても be で保存", await p.evaluate(() => db.words.some((w) => w.en === "be fond of")));
  await p.fill("#edit-en", "be good at");
  await p.fill("#edit-ja", "x");
  await p.click('#edit-form button[type="submit"]');
  check("be動詞の熟語も重複を見つける", (await p.textContent("#edit-warn")).includes("「be動詞 good at」はもう登録"),
    await p.textContent("#edit-warn"));
  await p.fill("#edit-en", "APPLE");
  await p.fill("#edit-ja", "x");
  await p.click('#edit-form button[type="submit"]');
  check("同じ英語は登録しない", (await p.textContent("#edit-warn")).includes("もう登録"));
  await p.click("#edit-cancel");
  check("追加で12件", (await p.textContent("#words-count")) === "12 件");
  await p.fill("#words-search", "be動詞 fond");
  check("単語帳は be動詞 と表示", (await p.textContent(".word-en")) === "be動詞 fond of");
  await p.click(".word-main");
  check("編集画面も be動詞 と表示", (await p.inputValue("#edit-en")) === "be動詞 fond of");
  await p.click("#edit-delete");
  await p.fill("#words-search", "友だち");
  await p.click(".word-main");
  await p.fill("#edit-ja", "友達になる");
  await p.click('#edit-form button[type="submit"]');
  await p.fill("#words-search", "");
  check("編集", await p.evaluate(() => db.words.some((w) => w.ja === "友達になる")));
  await p.fill("#words-search", "make");
  await p.click(".word-main");
  await p.click("#edit-delete");
  check("削除", await p.evaluate(() => db.words.length === 10));
  await p.fill("#words-search", "");

  // --- CSV ---
  const csv = path.join(tmp, "in.csv");
  fs.writeFileSync(csv, '英語,日本語訳,種類,例文\r\nbe interested in,～に興味がある,熟語,"I like music, art and ""manga""."\r\nquickly,速く,,\r\n,空,単語,\r\n');
  await p.click('.tab[data-view="settings"]');
  await p.setInputFiles("#csv-file", csv);
  await p.waitForTimeout(200);
  check("CSV読み込み", (await p.textContent("#csv-result")).includes("追加 2件") && (await p.textContent("#csv-result")).includes("4行目"),
    await p.textContent("#csv-result"));
  check("CSVの引用符", await p.evaluate(() => db.words.find((w) => w.en === "be interested in").example === 'I like music, art and "manga".'));
  const sjis = path.join(tmp, "sj.csv");
  // "teacher,先生,単語" を Shift_JIS で
  fs.writeFileSync(sjis, Buffer.concat([Buffer.from("teacher,"), Buffer.from([0x90, 0xe6, 0x90, 0xb6]), Buffer.from(","), Buffer.from([0x92, 0x50, 0x8c, 0xea]), Buffer.from("\r\n")]));
  await p.setInputFiles("#csv-file", sjis);
  await p.waitForTimeout(200);
  check("Shift_JISのCSV", await p.evaluate(() => db.words.some((w) => w.en === "teacher" && w.ja === "先生" && w.type === "word")));
  const [dl] = await Promise.all([p.waitForEvent("download"), p.click("#csv-export")]);
  const out = fs.readFileSync(await dl.path());
  check("CSV書き出し（BOMつき）", out[0] === 0xef && out[1] === 0xbb && out[2] === 0xbf && out.toString().includes("teacher,先生,単語"));
  // 練習はサンプルの10語だけで行う
  await p.evaluate(() => { db.words = db.words.slice(0, 10); saveDB(); });

  // --- カードめくり（今日の分）---
  await p.click('.tab[data-view="home"]');
  check("今日の分は新しい10語", (await p.textContent("#today-line")).includes("新しい単語 10語"));
  await p.click('[data-mode="cards"]');
  check("カードの英語を表示", (await p.textContent("#fc-en")).length > 0);
  // 最後の1枚で「知らない」を押しつづけても、先へ進んでおわれること
  let seenBe = false;
  for (let i = 0; i < 30 && (await p.isVisible("#view-study")); i++) {
    await p.click("#flashcard", { position: { x: 30, y: 60 } });
    const word = await en();
    if (word === "be good at") seenBe = (await p.textContent("#fc-en")) === "be動詞 good at";
    const last = (await p.evaluate(() => session.queue.length)) === 1;
    if (word === "apple" || last) {
      const before = await p.textContent("#study-progress");
      await p.click("#ans-unknown");
      if (await p.isVisible("#view-study")) {
        check("知らないで次へ進む", (await p.textContent("#study-progress")) !== before, before);
      }
    } else {
      await p.click("#ans-known");
    }
  }
  check("カードに be動詞 と表示", seenBe);
  check("カードめくり完了", (await p.textContent("#done-summary")).includes("10語のうち、知ってたのは 8語"), await p.textContent("#done-summary"));
  check("知らなかった単語の一覧", (await p.textContent("#done-missed-list")).includes("apple"));
  const apple = await p.evaluate(() => db.words.find((w) => w.en === "apple"));
  check("知らなかった単語は苦手になる", apple.lapses === 1 && apple.level === 0, JSON.stringify(apple));
  await p.click("#done-home");
  check("今日の学習 10", (await p.textContent("#stat-today")) === "10");
  check("連続 1日", (await p.textContent("#stat-streak")) === "1");
  check("2回とも知らなかった単語は今日の分に残る", (await p.textContent("#today-line")).includes("復習 2語"),
    await p.textContent("#today-line"));
  // 残りを片づける
  await p.click('[data-mode="cards"]');
  for (let i = 0; i < 10 && (await p.isVisible("#view-study")); i++) {
    await p.click("#flashcard", { position: { x: 30, y: 60 } });
    await p.click("#ans-known");
  }
  await p.click("#done-home");
  check("目標クリア", (await p.textContent("#today-line")).includes("クリア"));
  dialogs.length = 0;
  await p.click('[data-mode="cards"]');
  check("今日の分がないと知らせる", dialogs.length === 1 && dialogs[0].includes("おわって"));

  // --- 日 → 英（苦手だけ）---
  await p.click('[data-scope="weak"]');
  await p.click('[data-mode="ja2en"]');
  const weak = await p.evaluate(() => session.queue.map((id) => db.words.find((w) => w.id === id).en));
  check("苦手だけ = 知らなかった2語", weak.length === 2 && weak.includes("apple"), weak.join(","));
  const target = await en();
  check("アプリのキーボードを出す", await p.isVisible("#je-form .kb"));
  check("端末のキーボードは出さない",
    (await p.evaluate(() => $("je-input").readOnly)) && (await p.getAttribute("#je-input", "inputmode")) === "none");
  await tapKeys("ab c");
  await p.click('.kb-key[data-key="back"]');
  check("キーで書いて⌫で消せる", (await p.inputValue("#je-input")) === "ab ");
  await p.click('.kb-key[data-key="space"]');
  check("空白は続けて入らない", (await p.inputValue("#je-input")) === "ab ");
  await p.keyboard.press("Backspace");
  await p.keyboard.type("Xy");
  check("パソコンのキーボードでも書ける", (await p.inputValue("#je-input")) === "abxy");
  for (let i = 0; i < 4; i++) await p.click('.kb-key[data-key="back"]');

  // 端末のキーボードにしたとき
  await p.evaluate(() => { db.settings.appKeyboard = false; applyKeyboardMode(); });
  check("設定で端末のキーボード（英字）にできる",
    (await p.isHidden("#je-form .kb")) && (await p.getAttribute("#je-input", "inputmode")) === "email");
  await p.fill("#je-input", "あっぷる");
  await p.press("#je-input", "Enter");
  check("かなは採点せずに知らせる", (await p.isVisible("#je-warn")) && (await p.isHidden("#je-feedback")));
  await p.fill("#je-input", "");
  check("入力し直すと注意が消える", await p.isHidden("#je-warn"));
  await p.evaluate(() => { db.settings.appKeyboard = true; applyKeyboardMode(); });

  await p.click("#je-hint-btn");
  check("ヒント", (await p.textContent("#je-hint")) === (await p.evaluate((e) => hintFor(e), target)));
  await tapKeys(target + "x");
  await p.keyboard.press("Enter");
  check("つづりちがいは不正解", (await p.textContent("#je-feedback .fb-mark")).includes("ざんねん"));
  await p.click('#je-feedback [data-act="override"]');
  check("正解にする", (await p.textContent("#je-feedback .fb-mark")).includes("正解"));
  await p.click('#je-feedback [data-act="next"]');
  check("予定より早い正解ではレベルを上げない", await p.evaluate((e) => db.words.find((w) => w.en === e).level === 1, target));
  await p.click("#study-quit");

  // --- 英 → 日（全部）---
  await p.click('[data-scope="all"]');
  await p.click('[data-mode="en2ja"]');
  check("英語はかくしてある", await p.isHidden("#ej-en"));
  let word = await en();
  check("英→日もアプリのキーボード", await p.isVisible("#ej-form .kb"));
  await tapKeys(word);
  await p.click('#ej-form button[type="submit"]');
  check("つづり正解", (await p.textContent("#ej-spell")).includes("正解"));
  check("4択", (await p.locator(".choice").count()) === 4);
  await p.click('.choice:not([data-correct="1"])');
  check("意味をまちがえると不正解", (await p.textContent("#ej-feedback .fb-mark")).includes("ざんねん"));
  await p.click('#ej-feedback [data-act="next"]');
  await p.click("#ej-giveup");
  check("わからない → 英語を見せる", await p.isVisible("#ej-en"));
  await p.click('.choice[data-correct="1"]');
  check("4択は意味が合えば正解と表示", (await p.textContent("#ej-feedback .fb-mark")).includes("意味は正解")
    && (await p.isVisible("#ej-feedback .fb-note")));
  check("つづりをあきらめた単語は記録では不正解", await p.evaluate(() => session.pending === false));
  await p.click("#study-quit");

  // --- 翌日：まちがえた単語が先頭 ---
  await p.evaluate(() => {
    const D = Date;
    const off = 86400000;
    window.Date = class extends D {
      constructor(...a) { if (a.length) super(...a); else super(D.now() + off); }
      static now() { return D.now() + off; }
    };
    renderHome();
  });
  const order = await p.evaluate(() => todayQueue().review.map((w) => w.en));
  const lapsed = await p.evaluate(() => db.words.filter((w) => w.lapses > 0).map((w) => w.en));
  check("翌日は苦手な単語から復習", lapsed.every((e) => order.indexOf(e) < lapsed.length), order.join(","));
  check("翌日の連続日数", (await p.textContent("#streak-note")).includes("2日連続"));

  // --- 目標 ---
  await p.click('.tab[data-view="settings"]');
  await p.click("#goal-plus");
  check("目標を変える", await p.evaluate(() => db.settings.newPerDay === 11));

  // --- 効果音・同じ意味の単語・例文 ---
  await resetStorage(p);
  await p.reload();
  // 前の版で保存したサンプル（例文の訳がない）を開いたとき
  await p.evaluate(() => { for (const w of db.words) delete w.exampleJa; saveDB(); });
  await p.reload();
  check("前からあるサンプルにも例文の訳が入る",
    await p.evaluate(() => db.words.find((w) => w.en === "a lot of").exampleJa === "私の部屋にはたくさんの本があります。"));
  await p.evaluate(() => {
    window.__sfx = [];
    const play = Sfx.play.bind(Sfx);
    Sfx.play = (k) => { window.__sfx.push(k); return play(k); };
    // 読み上げた文を記録する（配列は「|」でつないで1回分）
    window.__said = [];
    const speak = Speech.speak.bind(Speech);
    Speech.speak = (t, o) => { window.__said.push([].concat(t).filter(Boolean).join(" | ")); return speak(t, o); };
    db.words.push(makeWord("many", "（数えられる）たくさんの", "word", "I have many friends.", "私には友だちがたくさんいます。"));
    saveDB();
  });
  const startWith = (mode, en) => p.evaluate(([mode, en]) => {
    scope = "all";
    startSession(mode);
    session.queue = [db.words.find((w) => w.en === en).id];
    session.total = session.words = 1;
    nextItem();
  }, [mode, en]);
  const sfx = () => p.evaluate(() => window.__sfx.splice(0).join(","));
  // 効果音のあとに読み上げるまで待ってから、読んだものを取り出す
  const said = async () => { await p.waitForTimeout(900); return p.evaluate(() => window.__said.splice(0)); };

  await startWith("ja2en", "a lot of");
  await tapKeys("many");
  await p.keyboard.press("Enter");
  check("同じ意味の別の単語は書き直し", (await p.isVisible("#je-alt")) && (await p.isHidden("#je-feedback"))
    && (await p.textContent("#je-alt")).includes("many"));
  check("書き直しのときは音を鳴らさない", (await sfx()) === "");
  await tapKeys("a lot of");
  await p.keyboard.press("Enter");
  check("正解でピンポン", (await sfx()) === "correct");
  check("ピンポンのあと単語と例文を読む", (await said()).pop() === "a lot of | There are a lot of books in my room.");
  check("答え合わせのあとに例文", await p.isVisible("#je-feedback .example"));
  check("例文の訳ははじめ隠す", await p.isHidden("#je-feedback .ex-ja"));
  await p.click("#je-feedback .example");
  check("例文をタップすると訳", (await p.isVisible("#je-feedback .ex-ja"))
    && (await p.textContent("#je-feedback .ex-ja")) === "私の部屋にはたくさんの本があります。");
  await p.click('#je-feedback [data-act="next"]');
  await p.click("#done-home");

  await startWith("ja2en", "apple");
  await tapKeys("aple");
  await p.keyboard.press("Enter");
  check("不正解でブブー", (await sfx()) === "wrong");
  await p.click('#je-feedback [data-act="override"]');
  check("正解にするとピンポン", (await sfx()) === "correct");
  await p.click("#study-quit");

  await startWith("en2ja", "apple");
  await tapKeys("aple");
  await p.click('#ej-form button[type="submit"]');
  check("つづりをまちがえるとブブー", (await sfx()) === "wrong");
  check("意味を選ぶ前は例文を読まない", (await said()).pop() === "apple");
  await p.click('.choice[data-correct="1"]');
  check("つづりをまちがえても意味が合えばピンポン", (await sfx()) === "correct");
  check("4択のあと単語と例文を読む", (await said()).pop() === "apple | I eat an apple every morning.");
  await p.click('#ej-feedback [data-act="next"]');
  check("つづりをまちがえた単語は苦手に入る", await p.evaluate(() => isWeak(db.words.find((w) => w.en === "apple"))));
  await p.click("#study-quit");

  await startWith("cards", "look for");
  check("カードの表に例文を出さない", await p.isHidden("#flashcard .example"));
  await p.click("#flashcard", { position: { x: 30, y: 60 } });
  check("カードの裏に例文", await p.isVisible("#flashcard .example"));
  await p.click("#flashcard .example");
  check("裏の例文をタップしてもカードはそのまま", (await p.isVisible("#flashcard .ex-ja")) && (await p.isVisible("#answer-buttons")));
  await p.click("#study-quit");

  await startWith("en2ja", "a lot of");
  await tapKeys("a lot of");
  await p.click('#ej-form button[type="submit"]');
  check("つづり正解でピンポン", (await sfx()) === "correct");
  check("意味を選ぶ前に例文を出さない", (await p.locator("#mode-en2ja .example:visible").count()) === 0);
  const choicesOk = await p.evaluate(() => {
    const w = db.words.find((x) => x.en === "a lot of");
    for (let i = 0; i < 50; i++) if (makeChoices(w, db.words).some((c) => c.en === "many")) return false;
    return true;
  });
  check("同じ意味の訳は4択に入れない", choicesOk);
  await p.click('.choice:not([data-correct="1"])');
  check("意味をまちがえるとブブー", (await sfx()) === "wrong");
  check("つづりが合って意味をまちがえると不正解", (await p.textContent("#ej-feedback .fb-mark")).includes("ざんねん")
    && (await p.isHidden("#ej-feedback .fb-note")));
  check("答え合わせのあとに例文（英→日）", await p.isVisible("#ej-feedback .example"));
  await p.click("#study-quit");

  await p.click('.tab[data-view="settings"]');
  await p.click("#set-sfx");
  check("効果音を消せる", await p.evaluate(() => db.settings.sfx === false && Sfx.play("correct") === false));

  await p.click('.tab[data-view="words"]');
  await p.click("#words-add");
  await p.fill("#edit-en", "visit");
  await p.fill("#edit-ja", "訪れる");
  await p.fill("#edit-example", "I visited Kyoto.");
  await p.fill("#edit-example-ja", "私は京都を訪れました。");
  await p.click('#edit-form button[type="submit"]');
  check("例文の訳を登録", await p.evaluate(() => db.words.find((w) => w.en === "visit").exampleJa === "私は京都を訪れました。"));
  const csv5 = path.join(tmp, "five.csv");
  fs.writeFileSync(csv5, "英語,日本語訳,種類,例文,例文の訳\r\nquiet,静かな,単語,Be quiet.,静かにしなさい。\r\n");
  await p.click("#edit-cancel");
  await p.click('.tab[data-view="settings"]');
  await p.setInputFiles("#csv-file", csv5);
  await p.waitForTimeout(200);
  check("CSVの5列目は例文の訳", await p.evaluate(() => db.words.find((w) => w.en === "quiet").exampleJa === "静かにしなさい。"));
  const [dl5] = await Promise.all([p.waitForEvent("download"), p.click("#csv-export")]);
  check("書き出しにも例文の訳", fs.readFileSync(await dl5.path(), "utf8").includes("quiet,静かな,単語,Be quiet.,静かにしなさい。"));

  // --- 今日やった単語 ---
  await resetStorage(p);
  await p.reload();
  dialogs.length = 0;
  await p.click('[data-scope="done"]');
  await p.click('[data-mode="ja2en"]');
  check("今日やった単語がないと知らせる", dialogs.length === 1 && dialogs[0].includes("まだ答えた単語がありません"));
  await p.click('[data-scope="today"]');
  await p.click('[data-mode="cards"]');
  for (let i = 0; i < 30 && (await p.isVisible("#view-study")); i++) {
    await p.click("#flashcard", { position: { x: 30, y: 60 } });
    await p.click((await en()) === "apple" ? "#ans-unknown" : "#ans-known");
  }
  await p.click("#done-home");
  check("カードのあとは今日の分が空", (await p.textContent("#today-line")).includes("復習 1語 ＋ 新しい単語 0語"),
    await p.textContent("#today-line"));
  check("今日やった単語の数", (await p.textContent("#scope-done-n")) === "（10）");
  await p.click('[data-scope="done"]');
  await p.click('[data-mode="ja2en"]');
  check("今日やった単語を書く問題で出す", await p.evaluate(() => session.queue.length === 10));
  check("知らなかった単語から出す", (await en()) === "apple");
  await tapKeys("apple");
  await p.keyboard.press("Enter");
  await p.click('#je-feedback [data-act="next"]');
  check("今日が復習日の単語は正解で進む", await p.evaluate(() => db.words.find((w) => w.en === "apple").level === 1));
  const known = await en();
  const before = await p.evaluate((e) => JSON.stringify(db.words.find((w) => w.en === e)), known);
  await tapKeys(known);
  await p.keyboard.press("Enter");
  await p.click('#je-feedback [data-act="next"]');
  check("知ってるの単語は正解しても次の日は変わらない", await p.evaluate(([e, b]) => {
    const w = db.words.find((x) => x.en === e), o = JSON.parse(b);
    return w.level === o.level && w.due === o.due;
  }, [known, before]));
  const missed = await en();
  await tapKeys("zz");
  await p.keyboard.press("Enter");
  await p.click('#je-feedback [data-act="next"]');
  check("書けなかった単語は最初から・苦手に", await p.evaluate((e) => {
    const w = db.words.find((x) => x.en === e);
    return w.level === 0 && w.due === todayStr() && isWeak(w);
  }, missed));
  check("今日の学習数は重ねて数えない", await p.evaluate(() => db.log[todayStr()].count === 10));
  await p.click("#study-quit");

  // --- 学年 ---
  await resetStorage(p);
  await p.reload();
  check("サンプルにも学年", await p.evaluate(() => db.words.find((w) => w.en === "borrow").grade === 2));
  await p.evaluate(() => { for (const w of db.words) delete w.grade; saveDB(); });
  await p.reload();
  check("前からある単語にも学年が入る", await p.evaluate(() =>
    db.words.find((w) => w.en === "apple").grade === 1 && db.words.find((w) => w.en === "take care of").grade === 2));
  check("many と much は別の意味", await p.evaluate(() =>
    !sameMeaning("（数えられる）たくさんの", "（数えられない）たくさんの") && sameMeaning("（数えられる）たくさんの", "たくさんの")));

  await p.click('.tab[data-view="settings"]');
  const packBtn = (g) => p.locator(`.pack-row[data-pack="g${g}"] button`);
  check("単語セットは小学生と学年ごと", (await p.locator("#pack-list > .pack-row").count()) === 4);
  await packBtn(1).click();
  const n1 = await p.evaluate(() => WORD_BANK[1].length);
  check("1年の単語を追加", (await p.evaluate(() => db.words.length)) === 10 + n1 && (await p.textContent("#pack-result")).includes(`${n1}語 追加`));
  check("追加ずみ", (await packBtn(1).textContent()).includes("追加ずみ") && (await packBtn(1).isDisabled()));
  check("追加した単語に例文と訳", await p.evaluate(() => {
    const w = db.words.find((x) => x.en === "be from");
    return w.grade === 1 && w.type === "idiom" && w.exampleJa === "私は京都出身です。";
  }));
  // 自分で直した訳は、2年のセットを入れても上書きしない
  await p.evaluate(() => { db.words.push(makeWord("visit", "おとずれる（自分の訳）", "word")); saveDB(); renderPacks(); });
  await packBtn(2).click();
  check("自分の訳はそのまま、学年はうめる", await p.evaluate(() => {
    const w = db.words.find((x) => x.en === "visit");
    return w.ja === "おとずれる（自分の訳）" && w.grade === 2 && w.example === "I visited Nara last summer.";
  }));
  check("すでにあった単語を知らせる", (await p.textContent("#pack-result")).includes("すでにあった 1語"));

  // 基本の単語（1年あつかい、複数形は別の単語）
  const nBefore = await p.evaluate(() => db.words.length);
  await p.click('.pack-row[data-pack="basic"] button');
  const nBasic = await p.evaluate(() => BASIC_WORDS.length);
  check("小学生の単語を追加", (await p.evaluate(() => db.words.length)) === nBefore + nBasic
    && (await p.textContent("#pack-result")).startsWith(`小学生の単語（小学校で習う単語）を ${nBasic}語 追加`), await p.textContent("#pack-result"));
  check("小学生の単語は学年「小学生」", await p.evaluate(() =>
    ["twelve", "Wednesday", "February", "men", "children"].every((e) => db.words.find((w) => w.en === e).grade === ELEMENTARY)));
  check("学年の表記と読み取り", await p.evaluate(() =>
    gradeLabel(ELEMENTARY) === "小学生" && gradeLabel(2) === "2年" && gradeLabel(0) === ""
    && parseGrade("小学生") === ELEMENTARY && parseGrade("小学校") === ELEMENTARY && parseGrade("中1") === 1 && parseGrade("") === 0));
  check("複数形は別の単語", await p.evaluate(() => {
    const men = db.words.find((w) => w.en === "men"), man = db.words.find((w) => w.en === "man");
    return men && man && men.id !== man.id && men.ja === "男の人たち（man の複数形）";
  }));
  check("単数と複数は同じ意味にしない", await p.evaluate(() => {
    const teeth = db.words.find((w) => w.en === "teeth");
    return !synonymAnswer("tooth", teeth, db.words) && !synonymAnswer("man", db.words.find((w) => w.en === "men"), db.words);
  }));

  await p.click('.tab[data-view="home"]');
  await p.click('#grade-filter [data-grade="2"]');
  check("学年の選択を覚える", await p.evaluate(() => db.settings.gradeFilter === 2));
  check("今日の残りに学年", (await p.textContent("#today-line")).startsWith("2年"));
  const q2 = await p.evaluate(() => { const { review, fresh } = todayQueue(); return [...review, ...fresh].map((w) => w.grade); });
  check("2年の単語だけ出す", q2.length === 10 && q2.every((g) => g === 2), q2.join(","));
  await p.click('[data-scope="all"]');
  await p.click('[data-mode="cards"]');
  check("全部も学年でしぼる", await p.evaluate(() => session.queue.every((id) => db.words.find((w) => w.id === id).grade === 2)));
  await p.click("#study-quit");
  dialogs.length = 0;
  await p.click('#grade-filter [data-grade="3"]');
  await p.click('[data-mode="cards"]');
  check("単語がない学年は追加をすすめる", dialogs.length === 1 && dialogs[0].includes("学年別の単語セット"));
  await p.click('#grade-filter [data-grade="-1"]');
  check("ホームで小学生を選べる", (await p.textContent("#today-line")).startsWith("小学生")
    && (await p.evaluate(() => { const { review, fresh } = todayQueue(); return [...review, ...fresh].every((w) => w.grade === ELEMENTARY); })),
    await p.textContent("#today-line"));
  await p.click('#grade-filter [data-grade="0"]');
  await p.click('[data-scope="today"]');

  await p.click('.tab[data-view="words"]');
  await p.click('#words-grade [data-grade="1"]');
  check("単語帳を学年でしぼる", (await p.textContent("#words-count")) === `${7 + n1} 件`, await p.textContent("#words-count"));
  await p.click('#words-grade [data-grade="-1"]');
  check("単語帳を小学生でしぼる", (await p.textContent("#words-count")) === `${nBasic} 件`
    && (await p.locator(".grade-chip").first().textContent()) === "小学生");
  await p.click('#words-grade [data-grade="1"]');
  check("学年を表示", (await p.locator(".grade-chip").first().textContent()) === "1年");
  await p.click("#words-add");
  check("追加は選んでいる学年で始まる", await p.evaluate(() => editGrade === 1));
  await p.fill("#edit-en", "crayon");
  await p.fill("#edit-ja", "クレヨン");
  await p.click('#edit-grade [data-grade="3"]');
  await p.click('#edit-form button[type="submit"]');
  check("学年を登録", await p.evaluate(() => db.words.find((w) => w.en === "crayon").grade === 3));
  await p.click("#edit-cancel");

  const csv6 = path.join(tmp, "six.csv");
  fs.writeFileSync(csv6, "英語,日本語訳,種類,例文,例文の訳,学年\r\nstapler,ホッチキス,単語,,,中2\r\ncrayons,クレヨンの箱,単語,,,小学生\r\n");
  await p.click('.tab[data-view="settings"]');
  await p.setInputFiles("#csv-file", csv6);
  await p.waitForTimeout(200);
  check("CSVの6列目は学年", await p.evaluate(() => db.words.find((w) => w.en === "stapler").grade === 2));
  const [dl6] = await Promise.all([p.waitForEvent("download"), p.click("#csv-export")]);
  const out6 = fs.readFileSync(await dl6.path(), "utf8");
  check("書き出しにも学年", out6.includes("stapler,ホッチキス,単語,,,2年") && out6.includes("crayons,クレヨンの箱,単語,,,小学生"));

  // --- 日付の切りかわり（朝4時）---
  const day = await p.evaluate(() => [
    todayStr(new Date(2026, 9, 31, 0, 30)),
    todayStr(new Date(2026, 9, 31, 3, 59)),
    todayStr(new Date(2026, 9, 31, 4, 0)),
    addDays("2026-10-31", 1),
    addDays("2026-03-01", -1),
  ]);
  check("朝4時までは前の日", JSON.stringify(day) === JSON.stringify(["2026-10-30", "2026-10-30", "2026-10-31", "2026-11-01", "2026-02-28"]),
    JSON.stringify(day));

  // 29日の夜と、30日の夜おそく（0:30）に勉強 → 31日の夜は「2日連続」
  {
    const c2 = await b.newContext();
    await c2.addInitScript(() => {
      const D = Date; let off = 0;
      window.__setNow = (ms) => { off = ms - D.now(); };
      window.Date = class extends D { constructor(...a) { if (a.length) super(...a); else super(D.now() + off); } static now() { return D.now() + off; } };
    });
    const q = await c2.newPage();
    await q.goto(URL);
    await resetStorage(q);
    await q.reload();
    for (const t of [[2026, 9, 29, 21, 0], [2026, 9, 31, 0, 30]]) {
      await q.evaluate((t) => __setNow(new Date(...t).getTime()), t);
      await q.click('[data-scope="all"]');
      await q.click('[data-mode="cards"]');
      for (let i = 0; i < 2; i++) {
        await q.click("#flashcard", { position: { x: 30, y: 60 } });
        await q.click("#ans-known");
      }
      await q.click("#study-quit");
    }
    check("夜12時すぎの勉強は前の日の分", await q.evaluate(() => db.log["2026-10-30"] && db.log["2026-10-30"].count === 2 && !db.log["2026-10-31"]));
    await q.evaluate(() => { __setNow(new Date(2026, 9, 31, 19, 0).getTime()); renderHome(); });
    check("夜おそくの勉強で連続日数が切れない", (await q.textContent("#stat-streak")) === "2"
      && (await q.textContent("#streak-note")).includes("3日連続"));

    // 同じアプリを2か所で開いていても、あとで保存した画面が先の学習を消さない
    const A = q;
    await A.evaluate(() => { __setNow(new Date(2026, 10, 1, 19, 0).getTime()); });
    const B = await c2.newPage();
    await B.goto(URL);
    await B.evaluate(() => { __setNow(new Date(2026, 10, 1, 19, 5).getTime()); });
    await B.click('[data-scope="all"]');
    await B.click('[data-mode="cards"]');
    for (let i = 0; i < 3; i++) {
      await B.click("#flashcard", { position: { x: 30, y: 60 } });
      await B.click("#ans-known");
    }
    await B.click("#study-quit");
    check("別の画面の保存を読みなおす", await A.evaluate(() => db.log["2026-11-01"] && db.log["2026-11-01"].count === 3));
    await A.click('[data-scope="all"]');
    await A.click('[data-mode="cards"]');
    await A.click("#flashcard", { position: { x: 30, y: 60 } });
    await A.click("#ans-known");
    await A.click("#study-quit");
    check("2か所で開いても学習が消えない", await B.evaluate(() =>
      JSON.parse(localStorage.getItem(STORE_KEY)).log["2026-11-01"].count >= 3));
    // 裏にいる間に保存された分も、前に出したときに読みなおす
    await A.evaluate(() => {
      const s = JSON.parse(localStorage.getItem(STORE_KEY));
      s.settings.newPerDay = 17;
      localStorage.setItem(STORE_KEY, JSON.stringify(s));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    check("前に出したときに読みなおす", await A.evaluate(() => db.settings.newPerDay === 17));

    // 知らせが届かず古い記録のままの画面が保存しても、別の画面の学習を消さずに合わせる
    const snap = await A.evaluate(() => JSON.stringify(db));
    // 答えた回数（同じ単語を2回答えても2と数える）
    const answers = (d) => d.log["2026-11-01"].correct + d.log["2026-11-01"].wrong;
    const reps = (d) => d.words.reduce((n, w) => n + (w.reps || 0), 0);
    const before = JSON.parse(snap);
    await B.evaluate(() => { __setNow(new Date(2026, 10, 1, 20, 0).getTime()); });
    await B.click('[data-mode="cards"]');
    for (let i = 0; i < 2; i++) {
      await B.click("#flashcard", { position: { x: 30, y: 60 } });
      await B.click("#ans-known");
    }
    await B.click("#study-quit");
    await A.evaluate((s) => { db = JSON.parse(s); }, snap);
    await A.click('#grade-filter [data-grade="1"]');
    const merged = await A.evaluate(() => JSON.parse(localStorage.getItem(STORE_KEY)));
    check("古い画面が保存しても学習を合わせて残す",
      answers(merged) === answers(before) + 2 && reps(merged) === reps(before) + 2 && merged.settings.gradeFilter === 1,
      JSON.stringify(merged.log["2026-11-01"]));
    check("バックアップは保存されている最新の記録", await A.evaluate(() => { db = { words: [], log: {} }; $("backup-save").click(); return db.words.length > 0; }));
    await c2.close();
  }

  // --- 記録がもどったり消えたりしたとき（控えの IndexedDB からもどす）---
  await resetStorage(p);
  await p.reload();
  await p.evaluate(() => storageReady);
  const studyCards = async (n) => {
    await p.click('[data-scope="all"]');
    await p.click('[data-mode="cards"]');
    for (let i = 0; i < n; i++) {
      await p.click("#flashcard", { position: { x: 30, y: 60 } });
      await p.click("#ans-known");
    }
    await p.click("#study-quit");
  };
  await studyCards(2);
  const oldJson = await p.evaluate(() => localStorage.getItem(STORE_KEY));
  await studyCards(3);
  await p.waitForTimeout(200);
  const revs = await p.evaluate(async () => [JSON.parse(localStorage.getItem(STORE_KEY)).rev, JSON.parse(await idbGet(STORE_KEY)).rev]);
  check("控えにも同じ記録を書く", revs[0] === revs[1], JSON.stringify(revs));
  const reps = () => p.evaluate(() => db.words.reduce((n, w) => n + (w.reps || 0), 0));
  const repsNow = await reps();

  // 端末が localStorage を前の状態にもどしてしまったとき
  await p.evaluate((j) => localStorage.setItem(STORE_KEY, j), oldJson);
  await p.reload();
  await p.evaluate(() => storageReady);
  check("前の状態にもどっても控えからもどす", (await reps()) === repsNow, `${await reps()} / ${repsNow}`);
  const last = await p.evaluate(() => db.diag[db.diag.length - 1]);
  check("もどしたことを記録に残す", last.restored === true && last.idb > last.ls && "persisted" in last, JSON.stringify(last));
  check("もどした記録は localStorage にも書きもどす", await p.evaluate(() =>
    JSON.parse(localStorage.getItem(STORE_KEY)).words.reduce((n, w) => n + (w.reps || 0), 0)) === repsNow);

  // 端末が localStorage を消してしまったとき
  const nWords = await p.evaluate(() => db.words.length);
  await p.evaluate(() => localStorage.removeItem(STORE_KEY));
  await p.reload();
  await p.evaluate(() => storageReady);
  check("消えても控えからもどす（単語がふえない）", (await reps()) === repsNow && (await p.evaluate(() => db.words.length)) === nWords);

  await p.click('.tab[data-view="settings"]');
  check("最後に保存した時刻を見せる", (await p.textContent("#save-status")).includes("最後に保存した時刻")
    && (await p.textContent("#save-status")).includes("控えから記録をもどした"));
  check("ふだんは何ももどさない", await p.evaluate(async () => {
    await new Promise((r) => setTimeout(r, 100));
    return !(await checkStorage());
  }));
  await p.click('.tab[data-view="home"]');

  // --- 小学生の単語を分類ごとに追加 ---
  await resetStorage(p);
  await p.reload();
  await p.evaluate(() => storageReady);
  await p.click('.tab[data-view="settings"]');
  const cats = await p.evaluate(() => BASIC_CATEGORIES.map((c) => [c.key, c.words.length]));
  check("小学生の分類の行", (await p.locator(".pack-sub .pack-row").count()) === cats.length && cats.length >= 10);
  check("すべての小学生の単語がどれかの分類に入る", await p.evaluate(() => {
    const ens = BASIC_CATEGORIES.flatMap((c) => c.words.map((w) => w[0]));
    return ens.length === BASIC_WORDS.length && new Set(ens).size === ens.length;
  }));
  const n0 = await p.evaluate(() => db.words.length);
  await p.click('.pack-row[data-pack="basic:colors"] button');
  check("分類ごとに追加（色）", (await p.evaluate(() => db.words.length)) === n0 + 9
    && (await p.textContent("#pack-result")).startsWith("小学生の「色」を 9語 追加")
    && (await p.evaluate(() => db.words.find((w) => w.en === "purple").grade === ELEMENTARY)),
    await p.textContent("#pack-result"));
  check("追加した分類は追加ずみ", (await p.textContent('.pack-row[data-pack="basic:colors"] button')).includes("追加ずみ"));
  const nBasicAll = await p.evaluate(() => BASIC_WORDS.length);
  check("まとめての行は残りの数", (await p.textContent('.pack-row[data-pack="basic"] button')).includes(`残り${nBasicAll - 9}語`));
  await p.click('.pack-row[data-pack="basic"] button');
  check("残りをまとめて追加", (await p.evaluate(() => db.words.length)) === n0 + nBasicAll
    && (await p.textContent("#pack-result")).includes("すでにあった 9語")
    && (await p.locator(".pack-sub .pack-row button:not([disabled])").count()) === 0);

  // --- 複数のユーザー ---
  // 前の版の記録（ユーザーの一覧がない）がそのまま最初のユーザーになる
  await resetStorage(p);
  await p.evaluate(() => {
    const old = { version: 1, settings: {}, log: { "2026-11-30": { count: 3, newCount: 3, correct: 3, wrong: 0 } },
      words: [makeWord("old word", "古い単語", "word")] };
    old.words[0].due = "2026-12-01"; old.words[0].level = 1; old.words[0].reps = 3;
    localStorage.setItem("eitango-v1", JSON.stringify(old));
  });
  await p.reload();
  await p.evaluate(() => storageReady);
  check("前の記録は最初のユーザーのまま", await p.evaluate(() =>
    users.list.length === 1 && users.current === "u1" && STORE_KEY === "eitango-v1"
    && db.words.length === 1 && db.words[0].en === "old word" && db.log["2026-11-30"].count === 3));
  check("今のユーザーを上に出す", (await p.textContent("#user-name")) === "ユーザー1");
  await p.click("#user-chip");
  check("名前をタップするとユーザーの画面", await p.isVisible("#users-panel"));
  await p.fill("#user-rename", "あね");
  await p.click('#user-rename-form button[type="submit"]');
  check("名前を変える", (await p.textContent("#user-name")) === "あね" && (await p.evaluate(() => currentUser().name === "あね")));
  const firstJson = await p.evaluate(() => localStorage.getItem("eitango-v1"));

  const primary = () => p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--primary").trim());
  check("最初のユーザーは前と同じ青", (await primary()) === "#2b5fab" && (await p.evaluate(() => currentUser().color === "blue")));
  await p.fill("#user-add-name", "いもうと");
  await p.click('#user-add-form button[type="submit"]');
  await p.evaluate(() => new Promise((r) => setTimeout(r, 200)));
  check("新しいユーザーに切りかわる", (await p.textContent("#user-name")) === "いもうと" && (await p.isVisible("#view-home"))
    && (await p.evaluate(() => users.list.length === 2 && STORE_KEY !== "eitango-v1")));
  check("新しいユーザーは別の色になる", (await primary()) !== "#2b5fab"
    && (await p.evaluate(() => users.list[1].color !== users.list[0].color)));
  check("新しいユーザーはサンプルから", await p.evaluate(() =>
    db.words.length === SAMPLE_WORDS.length && Object.values(db.log).every((d) => !d.count)));
  await p.click('[data-scope="today"]');
  await p.click('[data-mode="cards"]');
  for (let i = 0; i < 2; i++) {
    await p.click("#flashcard", { position: { x: 30, y: 60 } });
    await p.click("#ans-known");
  }
  await p.click("#study-quit");
  check("学習は新しいユーザーにだけ入る", (await p.textContent("#stat-today")) === "2"
    && (await p.evaluate(() => localStorage.getItem("eitango-v1"))) === firstJson);

  // 一覧が消えても控えからもどる
  await p.evaluate(() => new Promise((r) => setTimeout(r, 200)));
  await p.evaluate(() => localStorage.removeItem(USERS_KEY));
  await p.reload();
  await p.evaluate(() => storageReady);
  check("ユーザーの一覧も控えからもどす", await p.evaluate(() =>
    users.list.map((u) => u.name).join(",") === "あね,いもうと" && currentUser().name === "いもうと" && db.log[todayStr()].count === 2));

  await p.click('.tab[data-view="settings"]');
  await p.click('.user-row:not(.is-current) [data-act="switch"]');
  check("もとのユーザーにもどすと前の記録", (await p.textContent("#user-name")) === "あね"
    && (await p.evaluate(() => db.words.length === 1 && db.log["2026-11-30"].count === 3)));
  check("もどすと色ももどる", (await primary()) === "#2b5fab");
  await p.click('.tab[data-view="settings"]');
  await p.click('#user-colors [data-color="pink"]');
  check("色を選べる", (await primary()) === "#b8336e"
    && (await p.evaluate(() => JSON.parse(localStorage.getItem(USERS_KEY)).list[0].color === "pink"))
    && (await p.getAttribute('meta[name="theme-color"]', "content")) === "#b8336e"
    && (await p.locator('#user-colors .is-on').getAttribute("data-color")) === "pink");
  await p.reload();
  await p.evaluate(() => storageReady);
  check("開きなおしても色はそのまま", (await primary()) === "#b8336e");
  const imoutoKey = await p.evaluate(() => storeKeyFor(users.list[1].id));
  await p.click('.tab[data-view="settings"]');
  await p.click('.user-row:not(.is-current) [data-act="delete"]');
  check("ほかのユーザーを削除", await p.evaluate((k) => users.list.length === 1 && localStorage.getItem(k) === null, imoutoKey));
  check("今のユーザーは削除できない", (await p.locator('.user-row.is-current [data-act="delete"]').count()) === 0);
  await p.click('.tab[data-view="home"]');

  // --- 声の選び方 ---
  const voiceOrder = await p.evaluate(() => {
    const v = (name, lang, voiceURI, localService = true) => ({ name, lang, voiceURI: voiceURI || name, localService });
    const ipad = [
      v("Albert", "en-US"), v("Bad News", "en-US"), v("Eddy (English (US))", "en-US"), v("Fred", "en-US"),
      v("Daniel", "en-GB"), v("Alex", "en-US", "com.apple.speech.voice.Alex"), v("Kyoko", "ja-JP"),
      v("Samantha", "en-US", "com.apple.voice.compact.en-US.Samantha"), v("Aaron", "en-US"),
    ];
    // Samantha も Alex もない端末
    const other = [v("Albert", "en-US"), v("Daniel", "en-GB"), v("Ava (Premium)", "en-US", "com.apple.voice.premium.en-US.Ava"),
      v("Zoe (Enhanced)", "en-US", "com.apple.voice.enhanced.en-US.Zoe"), v("Kyoko", "ja-JP")];
    return { ipad: rankVoices(ipad).map((x) => x.name), other: rankVoices(other).map((x) => x.name),
      labels: rankVoices(ipad).map(voiceLabel) };
  });
  check("Samantha と Alex の2つだけ使う（Samantha が先）", JSON.stringify(voiceOrder.ipad) === JSON.stringify(["Samantha", "Alex"]),
    JSON.stringify(voiceOrder.ipad));
  check("一覧に女性・男性を出す", JSON.stringify(voiceOrder.labels) === JSON.stringify(["Samantha（女性・アメリカ英語）", "Alex（男性・アメリカ英語）"]));
  check("どちらもない端末では自然な声を先に、変わった声と英語以外は外す",
    JSON.stringify(voiceOrder.other) === JSON.stringify(["Ava (Premium)", "Zoe (Enhanced)", "Daniel"]), JSON.stringify(voiceOrder.other));
  check("変わった声しかないときは残す", await p.evaluate(() =>
    rankVoices([{ name: "Albert", lang: "en-US", voiceURI: "a" }]).length === 1));
  check("選んだ声で読む・なければ Samantha", await p.evaluate(() => {
    const keep = Speech.voices;
    Speech.voices = rankVoices([{ name: "Fred", lang: "en-US", voiceURI: "f" }, { name: "Samantha", lang: "en-US", voiceURI: "s" },
      { name: "Alex", lang: "en-US", voiceURI: "x" }]);
    const ok = Speech.pickVoice("").name === "Samantha" && Speech.pickVoice("x").name === "Alex"
      && Speech.pickVoice("f").name === "Samantha" && Speech.isMissing("f") && !Speech.isMissing("x") && !Speech.isMissing("");
    Speech.voices = keep;
    return ok;
  }));
  check("開いた直後でも声の一覧を読みなおす", await p.evaluate(() => {
    const keepVoices = Speech.voices, keepSupported = Speech.supported, keepGet = speechSynthesis.getVoices;
    Speech.voices = [];
    Speech.supported = true;
    speechSynthesis.getVoices = () => [{ name: "Alex", lang: "en-US", voiceURI: "x" }];
    const got = Speech.pickVoice("x");
    speechSynthesis.getVoices = keepGet;
    Speech.voices = keepVoices;
    Speech.supported = keepSupported;
    return got && got.name === "Alex";
  }));

  // 設定の一覧（Samantha と Alex がある端末を作って確かめる）
  await p.evaluate(() => {
    // 作り物の声では読み上げられないので、この間は読み上げを止めておく
    window.__keepVoices = Speech.voices;
    window.__keepSpeak = Speech.speak;
    Speech.speak = () => {};
    Speech.voices = rankVoices([{ name: "Samantha", lang: "en-US", voiceURI: "s" }, { name: "Alex", lang: "en-US", voiceURI: "x" },
      { name: "Daniel", lang: "en-GB", voiceURI: "d" }]);
    db.settings.voiceURI = "";
  });
  await p.click('.tab[data-view="settings"]');
  const opts = await p.$$eval("#set-voice option", (os) => os.map((o) => o.textContent));
  check("設定の声は Samantha と Alex だけ", JSON.stringify(opts) === JSON.stringify(["Samantha（女性・アメリカ英語）", "Alex（男性・アメリカ英語）"])
    && (await p.inputValue("#set-voice")) === "s", JSON.stringify(opts));
  await p.selectOption("#set-voice", "x");
  check("Alex を選ぶと覚える", await p.evaluate(() => db.settings.voiceURI === "x"));
  await p.evaluate(() => { db.settings.voiceURI = "gone"; renderSettings(); });
  check("選んだ声がないと知らせる", (await p.isVisible("#voice-missing")) && (await p.textContent("#voice-missing")).includes("Samantha"));
  await p.evaluate(() => {
    db.settings.voiceURI = "";
    saveDB();
    Speech.voices = window.__keepVoices;
    Speech.speak = window.__keepSpeak;
  });
  await p.click('.tab[data-view="home"]');

  // --- オフライン ---
  await p.goto(URL);
  await p.evaluate(() => navigator.serviceWorker.ready);
  await p.reload();
  await ctx.setOffline(true);
  await p.reload();
  check("オフラインで開ける", (await p.textContent(".topbar-title")) === "英単語ノート");
  await ctx.setOffline(false);

  check("エラーなし", errs.length === 0, errs.join(" / "));
  await b.close();
  console.log(failed ? `\n${failed} 件 NG` : "\nすべて ok");
  process.exit(failed ? 1 : 0);
})();
