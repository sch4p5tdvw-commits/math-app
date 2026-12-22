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

// 英語の声を、よさそうな順に。変わった声は外す（それしかないときは残す）
function rankVoices(list) {
  const en = list.filter((v) => /^en[-_]/i.test(v.lang));
  const usable = en.filter((v) => !ODD_VOICES.test(v.name));
  return (usable.length ? usable : en).slice().sort((a, b) => voiceScore(b) - voiceScore(a));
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

  // 選んだ声があればそれ、なければ（おまかせ）いちばんよさそうな声
  pickVoice(preferredURI) {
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
