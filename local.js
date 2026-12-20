// Reconhecimento sem API: um modelo treinado no Teachable Machine roda no próprio iPhone,
// e os preços vêm de dados/fipe.json (atualizado uma vez por mês pelo GitHub).
(function () {
  const IGNORAR = /^(outro|outros|fundo|nenhum|nada|background|other)s?$/i;
  let net = null, labels = [], fipe = { carros: {} };

  // Aceita o link do Teachable Machine (https://teachablemachine.withgoogle.com/models/XXXX/)
  // ou uma pasta do próprio site (modelo/) com model.json, metadata.json e weights.bin.
  async function load(url) {
    const base = url.endsWith("/") ? url : url + "/";
    const meta = await fetch(base + "metadata.json").then((r) => {
      if (!r.ok) throw new Error("Modelo não encontrado em " + base);
      return r.json();
    });
    labels = meta.labels || [];
    net = await tf.loadLayersModel(base + "model.json");
    tf.tidy(() => net.predict(tf.zeros([1, 224, 224, 3]))); // aquece
    return labels;
  }

  async function loadPrices() {
    try {
      const r = await fetch("dados/fipe.json", { cache: "no-cache" });
      if (r.ok) fipe = await r.json();
    } catch {}
    return fipe;
  }

  // Recorte quadrado em volta do carro, como o Teachable Machine espera (224 x 224).
  const sq = document.createElement("canvas");
  sq.width = sq.height = 224;
  function square(video, box) {
    const [x, y, w, h] = box, s = Math.max(w, h) * 1.08;
    const cx = x + w / 2, cy = y + h / 2;
    const g = sq.getContext("2d");
    g.fillStyle = "#000"; g.fillRect(0, 0, 224, 224);
    g.drawImage(video, cx - s / 2, cy - s / 2, s, s, 0, 0, 224, 224);
    return sq;
  }

  function classify(video, box) {
    const img = square(video, box);
    return tf.tidy(() => {
      const t = tf.browser.fromPixels(img).toFloat().div(127.5).sub(1).expandDims(0);
      return Array.from(net.predict(t).dataSync());
    });
  }

  // Combina várias leituras do mesmo carro: a etiqueta só aparece quando o resultado se firma.
  function vote(track, probs) {
    const k = 0.35;
    track.avg = track.avg ? track.avg.map((v, i) => v * (1 - k) + probs[i] * k) : probs.slice();
    track.samples = (track.samples || 0) + 1;
    const ranked = track.avg.map((p, i) => ({ label: labels[i], p })).sort((a, b) => b.p - a.p);
    return { ranked, top: ranked[0], firm: track.samples >= 3 && ranked[0].p >= 0.6 && !IGNORAR.test(ranked[0].label.trim()) };
  }

  const mil = (v) => (v >= 1000 ? "R$ " + Math.round(v / 1000).toLocaleString("pt-BR") + " mil" : "—");

  function result(label, p, ranked) {
    const f = fipe.carros[label] || null;
    const vals = f ? f.anos.map((a) => a.valor).filter(Boolean) : [];
    const lo = vals.length ? Math.min(...vals) : null, hi = vals.length ? Math.max(...vals) : null;
    const anos = f ? f.anos.map((a) => a.ano) : [];
    const zero = f ? (f.zero_km ? "0 km " + mil(f.zero_km) : "0 km: fora de linha") : "";
    const usado = lo ? (lo === hi ? "FIPE " + mil(lo) : `FIPE R$ ${Math.round(lo / 1000)}–${Math.round(hi / 1000)} mil`) : "";
    return {
      local: true,
      label, p, ranked: ranked.slice(0, 3), fipe: f,
      faixa: lo ? { lo, hi, de: Math.min(...anos), ate: Math.max(...anos) } : null,
      l1: label,
      l2: zero || "Sem preço na tabela",
      l3: usado,
    };
  }

  window.LocalId = { load, loadPrices, classify, vote, result, get ready() { return !!net; }, get labels() { return labels; }, get prices() { return fipe; } };
})();
