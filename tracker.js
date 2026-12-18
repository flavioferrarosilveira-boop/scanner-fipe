// Rastreador simples: liga as caixas detectadas em cada quadro às caixas do quadro anterior
// pela sobreposição (IoU), para cada carro manter o mesmo número enquanto aparece na tela.
(function () {
  function iou(a, b) {
    const x1 = Math.max(a[0], b[0]), y1 = Math.max(a[1], b[1]);
    const x2 = Math.min(a[0] + a[2], b[0] + b[2]), y2 = Math.min(a[1] + a[3], b[1] + b[3]);
    const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
    const uni = a[2] * a[3] + b[2] * b[3] - inter;
    return uni > 0 ? inter / uni : 0;
  }
  // Distância entre centros relativa ao tamanho: ajuda quando o carro anda rápido e a IoU cai.
  function near(a, b) {
    const dx = (a[0] + a[2] / 2) - (b[0] + b[2] / 2), dy = (a[1] + a[3] / 2) - (b[1] + b[3] / 2);
    return Math.hypot(dx, dy) / Math.max(a[2], a[3], b[2], b[3]);
  }

  class Tracker {
    constructor({ maxMisses = 25, smooth = 0.55 } = {}) {
      this.tracks = [];
      this.nextId = 1;
      this.maxMisses = maxMisses;
      this.smooth = smooth;
    }

    update(dets) {
      const pairs = [];
      this.tracks.forEach((t, ti) => dets.forEach((d, di) => {
        const s = iou(t.box, d.bbox);
        const n = near(t.box, d.bbox);
        if (s > 0.2 || n < 0.35) pairs.push({ ti, di, s: s + (0.35 - Math.min(n, 0.35)) });
      }));
      pairs.sort((a, b) => b.s - a.s);
      const usedT = new Set(), usedD = new Set();
      for (const p of pairs) {
        if (usedT.has(p.ti) || usedD.has(p.di)) continue;
        usedT.add(p.ti); usedD.add(p.di);
        const t = this.tracks[p.ti], d = dets[p.di], k = this.smooth;
        t.box = t.box.map((v, i) => v * (1 - k) + d.bbox[i] * k);
        t.score = d.score; t.hits++; t.misses = 0; t.seen = performance.now();
      }
      this.tracks.forEach((t, i) => { if (!usedT.has(i)) t.misses++; });
      dets.forEach((d, i) => {
        if (usedD.has(i)) return;
        this.tracks.push({ id: this.nextId++, box: d.bbox.slice(), score: d.score, hits: 1, misses: 0, seen: performance.now(), state: "new", tries: 0 });
      });
      const gone = this.tracks.filter((t) => t.misses > this.maxMisses);
      this.tracks = this.tracks.filter((t) => t.misses <= this.maxMisses);
      return gone;
    }

    visible() { return this.tracks.filter((t) => t.misses < 4 && t.hits >= 2); }
  }

  window.Tracker = Tracker;
  window.boxIou = iou;
})();
