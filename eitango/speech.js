// 端末に入っている英語音声で読み上げる（Web Speech API）。通信も料金もかからない。

// iPhone・iPad・Mac に英語の声として入っている、効果音のような声やロボットのような声。
// 発音の手本には向かないので、おまかせでは選ばず、一覧にも出さない
const ODD_VOICES =
  /^(Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Deranged|Good News|Hysterical|Jester|Junior|Kathy|Organ|Ralph|Superstar|Trinoids|Whisper|Wobble|Zarvox|Fred|Eddy|Flo|Grandma|Grandpa|Reed|Rocko|Sandy|Shelley)\b/i;

// 自然に聞こえることが多い声の名前
const NATURAL_VOICES = /^(Ava|Zoe|Samantha|Allison|Susan|Tom|Evan|Nathan|Joelle|Noelle|Alex|Nicky|Aaron|Google US English|Microsoft (Aria|Jenny|Guy))\b/i;

// 声の点数。プレミアム・拡張（高音質）＞ 自然な声 ＞ アメリカ英語 ＞ イギリス英語 の順
function voiceScore(v) {
  const id = `${v.name} ${v.voiceURI}`;
  let score = 0;
  if (/premium|プレミアム/i.test(id)) score += 100;
  else if (/enhanced|拡張|neural|natural/i.test(id)) score += 80;
  if (NATURAL_VOICES.test(v.name)) score += 40;
  if (/^en[-_]US/i.test(v.lang)) score += 20;
  else if (/^en[-_]GB/i.test(v.lang)) score += 10;
  if (v.localService) score += 5;
  return score;
}

// 使う声。アメリカ英語の Samantha（女性）と Alex（男性）のどちらかだけにする。
// 同じ声で聞きつづけたほうが発音を覚えやすいので、ほかの声はまぜない
const CHOSEN_VOICES = [
  { name: /^Samantha\b/i, label: "Samantha（女性・アメリカ英語）" },
  { name: /^Alex\b/i, label: "Alex（男性・アメリカ英語）" },
];

function chosenVoiceInfo(v) {
  return CHOSEN_VOICES.find((c) => c.name.test(v.name) && /^en[-_]US/i.test(v.lang)) || null;
}

// 使える声を、よさそうな順に。
// Samantha か Alex があればその2つだけ（それぞれいちばんよい1つ。Samantha が先）。
// どちらもない端末では、変わった声を外した英語の声（それしかないときは残す）
function rankVoices(list) {
  const en = list.filter((v) => /^en[-_]/i.test(v.lang));
  const byScore = (a, b) => voiceScore(b) - voiceScore(a);
  const chosen = CHOSEN_VOICES.map((c) => en.filter((v) => chosenVoiceInfo(v) === c).sort(byScore)[0]).filter(Boolean);
  if (chosen.length) return chosen;
  const usable = en.filter((v) => !ODD_VOICES.test(v.name));
  return (usable.length ? usable : en).slice().sort(byScore);
}

// 一覧に出す名前
function voiceLabel(v) {
  const c = chosenVoiceInfo(v);
  if (c) return c.label;
  return `${isHighQualityVoice(v) ? "★ " : ""}${v.name}（${v.lang}）`;
}

// プレミアム・拡張の声か（一覧で★をつける）
function isHighQualityVoice(v) {
  return /premium|プレミアム|enhanced|拡張|neural|natural/i.test(`${v.name} ${v.voiceURI}`);
}

const Speech = {
  supported: "speechSynthesis" in window && "SpeechSynthesisUtterance" in window,
  voices: [],

  init() {
    if (!this.supported) return;
    const load = () => {
      this.voices = rankVoices(speechSynthesis.getVoices());
    };
    load();
    // Chrome は声の一覧があとから届く
    speechSynthesis.addEventListener("voiceschanged", load);
  },

  // 声の一覧を読みなおす。開いた直後は一覧が届いていないことがあり、そのまま読むと
  // 端末の標準の声になって、あとから選んだ声に切りかわってしまう。
  // iPhone・iPad は最初の読み上げをタップの中でしか許さないので、待たずにその場で読みなおす
  refresh() {
    if (this.supported && this.voices.length === 0) this.voices = rankVoices(speechSynthesis.getVoices());
  },

  // 選んだ声が、この端末で見つからないか（一覧が届いてから判断する）
  isMissing(preferredURI) {
    return !!preferredURI && this.voices.length > 0 && !this.voices.some((v) => v.voiceURI === preferredURI);
  },

  // 選んだ声があればそれ、なければいちばんよさそうな声（Samantha か Alex があれば Samantha）
  pickVoice(preferredURI) {
    this.refresh();
    if (preferredURI) {
      const v = this.voices.find((x) => x.voiceURI === preferredURI);
      if (v) return v;
    }
    return this.voices[0] || null;
  },

  // text に配列を渡すと、順番に続けて読む（単語のあとに例文、など）
  speak(text, opts = {}) {
    const texts = [].concat(text).filter(Boolean);
    if (!this.supported || texts.length === 0) return;
    speechSynthesis.cancel();
    const voice = this.pickVoice(opts.voiceURI);
    for (const t of texts) {
      const u = new SpeechSynthesisUtterance(t);
      if (voice) u.voice = voice;
      u.lang = voice ? voice.lang : "en-US";
      u.rate = opts.rate || 0.9;
      speechSynthesis.speak(u);
    }
  },

  stop() {
    if (this.supported) speechSynthesis.cancel();
  },
};

Speech.init();
