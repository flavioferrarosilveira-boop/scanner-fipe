// Scanner FIPE: câmera ao vivo + detecção de carros no aparelho.
// Jeitos de reconhecer o modelo (o primeiro configurado vale):
//  - Gemini: chave gratuita do Google AI Studio; a FIPE é consultada direto do celular;
//  - Teachable Machine: modelo treinado por você, rodando no iPhone + dados/fipe.json;
//  - servidor: Claude via Cloudflare Worker (pago por uso).
(function () {
  const $ = (id) => document.getElementById(id);
  const video = $("video"), canvas = $("overlay"), ctx = canvas.getContext("2d");
  const CFG = window.SCANNER_CONFIG || {};
  const VEHICLES = new Set(["car", "truck"]);
  const MAX_PARALLEL = 3;      // consultas ao servidor ao mesmo tempo
  const MIN_HITS = 4;          // quadros seguidos antes de identificar (evita falsos positivos)
  const MIN_WIDTH = 0.12;      // largura mínima do carro, em fração do quadro
  const RETRY_MS = 4000;       // tenta de novo um carro pouco confiável depois desse tempo, se ficar maior

  const store = {
    get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  };
  const settings = () => ({
    server: (store.get("sf.server", CFG.server || "") || "").replace(/\/+$/, ""),
    token: store.get("sf.token", ""),
    fast: store.get("sf.fast", "0") === "1",
    modelo: (store.get("sf.modelo", CFG.modelo || "") || "").trim(),
    gemini: (store.get("sf.gemini", "") || "").trim(),
  });
  const mode = () => (settings().gemini ? "gemini" : LocalId.ready ? "local" : settings().server ? "server" : "none");
  const GEMINI_PARALLEL = 2;   // o plano gratuito do Gemini aceita poucas consultas por minuto
  let geminiModel = "";
  const LOCAL_EVERY_MS = 350;  // intervalo entre leituras do mesmo carro no modo sem API
  const NAO_TREINADO = 8;      // leituras sem resultado firme antes de dizer "modelo não treinado"

  let model = null, tracker = new Tracker(), running = false, inflight = 0;
  // Diagnóstico: o que o app está fazendo, para mostrar nas configurações.
  const diag = { frames: 0, t0: 0, fps: 0, agora: 0, vistos: new Set(), erros: 0, ultimoErro: "", backend: "" };
  const detectorBase = () => (settings().fast ? "lite_mobilenet_v2" : "mobilenet_v2");
  const results = new Map();   // id do carro -> { carro, fipe, crop, box }
  const recent = [];           // carros que sumiram há pouco, para reaproveitar o resultado se voltarem

  const brl = (v) => (typeof v === "number" && isFinite(v) ? v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 }) : "—");
  const short = (c) => [c.modelo, c.versao_provavel && c.versao_provavel.split(" ").slice(0, 2).join(" ")].filter(Boolean).join(" ");
  const brandShort = (s) => String(s || "").replace(/^.*-\s*/, "").replace(/^VolksWagen$/i, "Volkswagen");

  // ---------- servidor ----------
  async function api(path, opts = {}) {
    const s = settings();
    // Anos e preços: sem servidor, consulta a FIPE direto do celular.
    if ((mode() !== "server") && /^\/(years|price)\?/.test(path)) {
      const q = new URLSearchParams(path.split("?")[1]);
      return path.startsWith("/years") ? FipeClient.years(q.get("marca"), q.get("modelo"))
        : FipeClient.price({ marca: q.get("marca"), modelo: q.get("modelo"), ano: q.get("ano") });
    }
    if (!s.server) throw new Error("Configure o endereço do servidor (ícone de engrenagem).");
    const r = await fetch(s.server + path, { ...opts, headers: { ...(opts.headers || {}), "x-app-token": s.token } });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.erro || `Erro ${r.status}`);
    return data;
  }

  // ---------- câmera e detector ----------
  async function start() {
    const msg = $("introMsg");
    $("start").disabled = true;
    try {
      msg.textContent = "Abrindo a câmera…";
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      });
      video.srcObject = stream;
      await video.play();
      msg.textContent = "Carregando o detector de carros…";
      await tf.ready();
      model = await cocoSsd.load({ base: detectorBase() });
      diag.backend = tf.getBackend();
      msg.textContent = "Carregando o reconhecedor de modelos…";
      await setupLocal();
      $("intro").classList.add("hidden");
      $("badge").textContent = liveText();
      $("badge").classList.add("live");
      running = true;
      updateNotice();
      diag.t0 = performance.now();
      loop();
    } catch (e) {
      msg.textContent = e && e.name === "NotAllowedError"
        ? "Permissão da câmera negada. Libere em Ajustes › Safari › Câmera e tente de novo."
        : "Não foi possível iniciar: " + (e.message || e);
      $("start").disabled = false;
    }
  }

  // Carrega o modelo do Teachable Machine (link nas configurações ou pasta modelo/ do site) e a tabela FIPE.
  async function setupLocal() {
    await LocalId.loadPrices();
    const url = settings().modelo || "modelo/";
    try {
      await LocalId.load(url);
      $("badge").dataset.mode = "sem API";
    } catch (e) {
      if (settings().modelo) toast("Não carreguei o modelo: confira o link");
    }
  }

  // Modo sem API: lê alguns carros por quadro e firma a etiqueta depois de leituras parecidas.
  function localPass() {
    const now = performance.now(), vw = video.videoWidth;
    const due = tracker.visible()
      .filter((t) => t.misses === 0 && t.box[2] / vw >= MIN_WIDTH && now - (t.lastCls || 0) > LOCAL_EVERY_MS)
      .sort((a, b) => (a.lastCls || 0) - (b.lastCls || 0))
      .slice(0, 2);
    for (const t of due) {
      t.lastCls = now;
      const v = LocalId.vote(t, LocalId.classify(video, t.box));
      if (!v.firm) continue;
      const prev = results.get(t.id);
      if (prev && prev.label === v.top.label) { prev.p = v.top.p; prev.ranked = v.ranked.slice(0, 3); continue; }
      let thumb = "";
      try { thumb = crop(t.box); } catch {}
      results.set(t.id, { ...LocalId.result(v.top.label, v.top.p, v.ranked), crop: thumb, at: now });
      t.state = "done";
      addChip(t.id);
    }
  }

  async function loop() {
    if (!running) return;
    if (video.readyState >= 2 && video.videoWidth) {
      try {
        const preds = await model.detect(video, 20, 0.4);
        const dets = preds.filter((p) => VEHICLES.has(p.class));
        const gone = tracker.update(dets);
        for (const t of gone) if (t.state === "done") recent.push({ box: t.box, id: t.id, at: performance.now() });
        while (recent.length && performance.now() - recent[0].at > 3000) recent.shift();
        for (const t of tracker.tracks) { consider(t); if (t.hits >= MIN_HITS) diag.vistos.add(t.id); }
        if (mode() === "local") localPass();
        draw();
        diag.frames++; diag.erros = 0;
        diag.agora = tracker.visible().length;
        const dt = (performance.now() - diag.t0) / 1000;
        if (dt > 2) { diag.fps = diag.frames / dt; diag.frames = 0; diag.t0 = performance.now(); }
        if (!toast.h) $("badge").textContent = liveText();
      } catch (e) {
        // Um erro num quadro não pode parar o app. Se repetir, troca para o modo compatível (mais lento).
        diag.erros++; diag.ultimoErro = String((e && e.message) || e);
        if (diag.erros === 5 && tf.getBackend() !== "cpu") {
          await tf.setBackend("cpu"); diag.backend = "cpu";
          toast("Modo compatível ligado");
        }
      }
    }
    requestAnimationFrame(loop);
  }

  // Decide se um carro rastreado deve ser enviado para identificação.
  function consider(t) {
    const vw = video.videoWidth;
    if (t.state === "new") {
      // Carro que sumiu e voltou no mesmo lugar: reaproveita o resultado.
      const back = recent.find((r) => boxIou(r.box, t.box) > 0.3);
      if (back && results.has(back.id)) {
        results.set(t.id, results.get(back.id));
        t.state = "done";
        return;
      }
    }
    const m = mode();
    if (m === "local" || m === "none") return; // o modo Teachable Machine cuida, ou não há reconhecedor
    if (m === "gemini" && Gemini.paused) return;
    const big = t.box[2] / vw >= MIN_WIDTH;
    const fresh = t.misses === 0 && t.hits >= MIN_HITS && big && inflight < (m === "gemini" ? GEMINI_PARALLEL : MAX_PARALLEL);
    if (t.state === "new" && fresh) identify(t);
    else if (t.state === "done" && fresh && t.tries < 2) {
      const r = results.get(t.id);
      const weak = r && r.carro && r.carro.confianca < 0.5;
      if (weak && performance.now() - r.at > RETRY_MS && t.box[2] * t.box[3] > r.area * 1.5) identify(t);
    }
  }

  function crop(box) {
    const vw = video.videoWidth, vh = video.videoHeight;
    const pad = 0.1;
    let [x, y, w, h] = box;
    const x2 = Math.min(vw, x + w * (1 + pad)), y2 = Math.min(vh, y + h * (1 + pad));
    x = Math.max(0, x - w * pad); y = Math.max(0, y - h * pad);
    w = x2 - x; h = y2 - y;
    if (w < 32 || h < 32) throw new Error("Carro fora do quadro");
    const k = Math.min(1, 1024 / Math.max(w, h));
    const c = document.createElement("canvas");
    c.width = Math.round(w * k); c.height = Math.round(h * k);
    c.getContext("2d").drawImage(video, x, y, w, h, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.86);
  }

  async function identify(t) {
    t.state = "pending"; t.tries++; inflight++;
    const area = t.box[2] * t.box[3];
    try {
      const dataUrl = crop(t.box);
      let r;
      if (mode() === "gemini") {
        const key = settings().gemini;
        geminiModel = geminiModel || (await Gemini.pickModel(key));
        const carro = await Gemini.identify(key, geminiModel, dataUrl.split(",")[1]);
        r = { carro };
        if (carro.carro) r.fipe = await FipeClient.lookup(carro).catch((e) => ({ erro: e.message }));
      } else {
        r = await api("/identify", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ image: dataUrl.split(",")[1] }),
        });
      }
      if (!r.carro || !r.carro.carro) { t.state = "notcar"; return; }
      const prev = results.get(t.id);
      if (!prev || r.carro.confianca >= prev.carro.confianca) {
        results.set(t.id, { ...r, crop: dataUrl, at: performance.now(), area, key: t.id, modo: mode() });
        addChip(t.id);
      }
      t.state = "done";
    } catch (e) {
      t.state = e.limit ? "new" : "error"; t.error = e.message; t.tries = e.limit ? t.tries - 1 : t.tries;
      diag.ultimoErro = e.message;
      if (/servidor|senha|Gemini|FIPE/i.test(e.message)) toast(e.message);
    } finally { inflight--; }
  }

  // ---------- desenho ----------
  let map = { s: 1, ox: 0, oy: 0 };
  function fit() {
    const dpr = window.devicePixelRatio || 1;
    const cw = canvas.clientWidth, ch = canvas.clientHeight;
    if (canvas.width !== cw * dpr) { canvas.width = cw * dpr; canvas.height = ch * dpr; }
    const s = Math.max(cw / video.videoWidth, ch / video.videoHeight);
    map = { s, ox: (cw - video.videoWidth * s) / 2, oy: (ch - video.videoHeight * s) / 2, dpr };
  }
  const toScreen = (b) => [b[0] * map.s + map.ox, b[1] * map.s + map.oy, b[2] * map.s, b[3] * map.s];

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  function draw() {
    fit();
    ctx.setTransform(map.dpr, 0, 0, map.dpr, 0, 0);
    ctx.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);
    for (const t of tracker.visible()) {
      if (t.state === "notcar") continue;
      const [x, y, w, h] = toScreen(t.box);
      const r = results.get(t.id);
      const color = r ? "#1240e0" : t.state === "error" ? "#d3123f" : "#ffffff";
      ctx.lineWidth = 3; ctx.strokeStyle = color;
      roundRect(x, y, w, h, 10); ctx.stroke();

      let l1, l2, l3;
      if (r && r.l1) { l1 = r.l1; l2 = r.l2; l3 = r.l3; }
      else if (r && r.carro) {
        l1 = `${brandShort(r.carro.fabricante)} ${short(r.carro)} ${r.carro.ano_mais_provavel || ""}`.trim();
        l2 = r.fipe && r.fipe.valor ? `FIPE ${brl(r.fipe.valor)}` : r.fipe && r.fipe.erro ? "FIPE não encontrada" : "FIPE…";
        if (r.fipe && "zero_km" in r.fipe) l3 = r.fipe.zero_km ? `0 km ${brl(r.fipe.zero_km)}` : "0 km: fora de linha";
      } else if (t.state === "pending") { l1 = "Identificando…"; }
      else if (t.state === "error") { l1 = "Erro — toque para tentar"; }
      else if (t.box[2] / video.videoWidth < MIN_WIDTH) { l1 = "Aproxime"; }
      else if (t.samples >= NAO_TREINADO) { l1 = "Modelo não treinado"; }
      else if (t.samples) { l1 = "Reconhecendo…"; }
      else { l1 = "Carro"; }

      ctx.font = "600 15px Inter, sans-serif";
      const w1 = ctx.measureText(l1).width;
      ctx.font = "700 18px 'Space Grotesk', sans-serif";
      const w2 = l2 ? ctx.measureText(l2).width : 0;
      ctx.font = "600 15px Inter, sans-serif";
      const w3 = l3 ? ctx.measureText(l3).width : 0;
      const bw = Math.max(w1, w2, w3) + 20, bh = l3 ? 70 : l2 ? 50 : 30;
      let bx = Math.min(Math.max(4, x), canvas.clientWidth - bw - 4), by = y - bh - 6;
      if (by < 60) by = y + 6;
      ctx.fillStyle = r ? "#1240e0" : "rgba(0,0,0,.72)";
      roundRect(bx, by, bw, bh, 10); ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.font = "600 15px Inter, sans-serif"; ctx.fillText(l1, bx + 10, by + 20);
      if (l2) { ctx.font = "700 18px 'Space Grotesk', sans-serif"; ctx.fillText(l2, bx + 10, by + 42); }
      if (l3) { ctx.font = "600 15px Inter, sans-serif"; ctx.fillText(l3, bx + 10, by + 62); }
      t.hit = [Math.min(x, bx), Math.min(y, by), Math.max(x + w, bx + bw) - Math.min(x, bx), Math.max(y + h, by + bh) - Math.min(y, by)];
    }
  }

  canvas.addEventListener("click", (e) => {
    const rect = canvas.getBoundingClientRect();
    const px = e.clientX - rect.left, py = e.clientY - rect.top;
    const hits = tracker.visible().filter((t) => t.hit && px >= t.hit[0] && px <= t.hit[0] + t.hit[2] && py >= t.hit[1] && py <= t.hit[1] + t.hit[3]);
    const t = hits.sort((a, b) => a.box[2] * a.box[3] - b.box[2] * b.box[3])[0];
    if (!t) return;
    if (results.has(t.id)) openDetails(t.id);
    else if (mode() === "local" || mode() === "none") return;
    else if (t.state === "error" || t.state === "new") { t.state = "new"; t.tries = 0; if (inflight < MAX_PARALLEL && !Gemini.paused) identify(t); }
  });

  // ---------- faixa de carros vistos ----------
  function addChip(id) {
    const r = results.get(id);
    const strip = $("strip");
    strip.classList.remove("hidden");
    let b = strip.querySelector(`[data-id="${id}"]`);
    if (!b) {
      b = document.createElement("button");
      b.className = "chip"; b.dataset.id = id;
      b.innerHTML = '<img alt=""><div><b></b><span></span></div>';
      b.addEventListener("click", () => openDetails(id));
      strip.prepend(b);
    }
    b.querySelector("img").src = r.crop;
    if (r.local) {
      b.querySelector("b").textContent = r.l1;
      b.querySelector("span").textContent = [r.l2, r.l3].filter(Boolean).join(" · ");
      return;
    }
    b.querySelector("b").textContent = `${brandShort(r.carro.fabricante)} ${short(r.carro)}`;
    b.querySelector("span").textContent = r.fipe && r.fipe.valor
      ? `FIPE ${brl(r.fipe.valor)}${r.fipe.zero_km ? " · 0 km " + brl(r.fipe.zero_km) : ""}` : "FIPE não encontrada";
  }

  // ---------- detalhes ----------
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  function openLocalDetails(r) {
    const f = r.fipe;
    $("sTitle").textContent = "Detalhes do carro";
    const body = $("sBody");
    body.replaceChildren();
    if (r.crop) { const img = el("img", "crop"); img.src = r.crop; img.alt = "Recorte do carro"; body.append(img); }
    body.append(el("div", "brand", f ? f.marca : "Reconhecido no aparelho"), el("div", "model", r.label));
    const pct = Math.round(r.p * 100);
    const bar = el("div", "bar"); const fill = el("i"); fill.style.width = pct + "%"; bar.append(fill);
    body.append(el("p", "note", `Confiança do reconhecimento: ${pct}%`), bar);
    const outros = r.ranked.slice(1).filter((x) => x.p >= 0.05);
    if (outros.length) body.append(el("p", "note", "Também parecido com: " + outros.map((x) => `${x.label} (${Math.round(x.p * 100)}%)`).join(", ")));

    if (!f) {
      body.append(el("p", "note", "Este modelo não está em dados/carros.json, então não tenho o preço dele. Veja o README para adicionar."));
      $("sheet").showModal();
      return;
    }
    const zk = el("div", "fipe");
    zk.append(el("small", null, "Preço de fábrica (0 km na FIPE)"), el("strong", null, f.zero_km ? brl(f.zero_km) : "Fora de linha"),
      el("small", null, f.zero_km ? "Valor de tabela do carro novo" : "A FIPE não tem valor de 0 km: o modelo ou esta versão não é mais vendido"));
    body.append(zk);

    body.append(el("h3", null, "Valor FIPE por ano"));
    body.append(el("p", "note", "Pela imagem não dá para saber o ano. Veja a linha do ano do carro."));
    const tbl = el("table"), tb = el("tbody");
    f.anos.forEach((a) => { const tr = el("tr"); tr.append(el("td", null, String(a.ano)), el("td", null, a.combustivel || ""), el("td", "n", brl(a.valor))); tb.append(tr); });
    tbl.append(tb); body.append(tbl);

    body.append(el("p", "note", `Versão de referência: ${f.versao}${f.codigo_fipe ? " (código " + f.codigo_fipe + ")" : ""}. Tabela de ${f.mes_referencia || "?"}.`));
    if (f.outras_versoes && f.outras_versoes.length) body.append(el("p", "note", "Outras versões (preços diferentes): " + f.outras_versoes.join("; ")));
    body.append(el("p", "note", "Confira sempre o valor no site oficial da FIPE antes de negociar."));
    $("sheet").showModal();
  }

  function openDetails(id) {
    const r = results.get(id);
    if (!r) return;
    if (r.local) return openLocalDetails(r);
    const c = r.carro, f = r.fipe || {};
    $("sTitle").textContent = "Detalhes do carro";
    const body = $("sBody");
    body.replaceChildren();
    const img = el("img", "crop"); img.src = r.crop; img.alt = "Recorte do carro"; body.append(img);
    body.append(el("div", "brand", c.fabricante), el("div", "model", [c.modelo, c.versao_provavel].filter(Boolean).join(" ")));
    const pills = el("div", "pills");
    [c.ano_min && c.ano_max ? (c.ano_min === c.ano_max ? c.ano_min : `${c.ano_min}–${c.ano_max}`) : "", c.combustivel, c.carroceria, c.cor]
      .filter(Boolean).forEach((p) => pills.append(el("span", "pill", p)));
    body.append(pills);

    const pct = Math.round(Math.max(0, Math.min(1, c.confianca || 0)) * 100);
    const bar = el("div", "bar"); const fill = el("i"); fill.style.width = pct + "%"; bar.append(fill);
    body.append(el("p", "note", `Confiança do reconhecimento: ${pct}%`), bar);
    if (c.pistas) body.append(el("p", "note", "Pistas: " + c.pistas));

    const box = el("div", "fipe");
    if (f.valor) {
      box.append(el("small", null, "Valor FIPE"), el("strong", null, brl(f.valor)),
        el("small", null, [f.modelo, f.ano === 32000 ? "Zero km" : f.ano, f.combustivel].filter(Boolean).join(" · ")),
        el("small", null, [f.codigo_fipe && "Código " + f.codigo_fipe, f.mes_referencia && "Ref. " + f.mes_referencia].filter(Boolean).join(" · ")));
    } else {
      box.append(el("small", null, "Valor FIPE"), el("strong", null, "—"), el("small", null, f.erro || "Não encontrado"));
    }
    body.append(box);
    if ("zero_km" in f) {
      const zk = el("div", "fipe zero");
      zk.append(el("small", null, "Preço de fábrica (0 km na FIPE, mesma versão)"), el("strong", null, f.zero_km ? brl(f.zero_km) : "Fora de linha"),
        el("small", null, f.zero_km ? "Valor de tabela do carro novo" : "Esta versão não é mais vendida nova"));
      body.append(zk);
    }

    if (f.ids) {
      body.append(el("h3", null, "Ano"));
      const years = el("div", "opts"); years.textContent = "Carregando…"; body.append(years);
      loadYears(id, f.ids.marca, f.ids.modelo, years);
      if (f.alternativas && f.alternativas.length) {
        body.append(el("h3", null, "Outras versões na FIPE"));
        const alts = el("div", "opts");
        f.alternativas.forEach((a) => {
          const b = el("button", null, a.nome); b.type = "button";
          b.onclick = async () => {
            years.textContent = "Carregando…";
            r.fipe = { ...r.fipe, modelo: a.nome, ids: { ...r.fipe.ids, modelo: a.codigo } };
            const ys = await api(`/years?marca=${encodeURIComponent(f.ids.marca)}&modelo=${encodeURIComponent(a.codigo)}`);
            const want = String(c.ano_mais_provavel);
            const y = ys.find((v) => String(v.code).startsWith(want)) || ys[0];
            await choose(id, { marca: f.ids.marca, modelo: a.codigo, ano: y.code });
          };
          alts.append(b);
        });
        body.append(alts);
      }
    }
    if (c.alternativas && c.alternativas.length) {
      body.append(el("p", "note", (r.modo === "gemini" ? "O Gemini também considerou: " : "O Claude também considerou: ") + c.alternativas.map((a) => `${brandShort(a.fabricante)} ${a.modelo} ${a.versao_provavel || ""} (${Math.round((a.confianca || 0) * 100)}%)`.trim()).join("; ")));
    }
    body.append(el("p", "note", "Confira sempre o valor no site oficial da FIPE antes de negociar."));
    $("sheet").showModal();
  }

  async function loadYears(id, marca, modelo, wrap) {
    try {
      const ys = await api(`/years?marca=${encodeURIComponent(marca)}&modelo=${encodeURIComponent(modelo)}`);
      wrap.replaceChildren();
      const cur = results.get(id).fipe.ids.ano;
      ys.forEach((y) => {
        const b = el("button", y.code === cur ? "on" : null, y.name); b.type = "button";
        b.onclick = () => choose(id, { marca, modelo, ano: y.code });
        wrap.append(b);
      });
    } catch (e) { wrap.textContent = e.message; }
  }

  async function choose(id, ids) {
    const r = results.get(id);
    try {
      const p = await api(`/price?marca=${encodeURIComponent(ids.marca)}&modelo=${encodeURIComponent(ids.modelo)}&ano=${encodeURIComponent(ids.ano)}`);
      r.fipe = { ...r.fipe, ...p, erro: null };
      addChip(id);
      openDetails(id);
    } catch (e) { toast(e.message); }
  }

  // ---------- configurações ----------
  function diagText() {
    return [
      `Câmera: ${video.videoWidth || 0} x ${video.videoHeight || 0}`,
      `Detector: ${model ? detectorBase() : "não carregado"} (${diag.backend || "?"})`,
      `Quadros por segundo: ${diag.fps.toFixed(1)}`,
      `Carros na tela: ${diag.agora} · vistos: ${diag.vistos.size}`,
      `Reconhecimento: ${{ gemini: "Gemini " + (geminiModel || "(modelo ainda não escolhido)"), local: "Teachable Machine, " + LocalId.labels.length + " classes", server: "servidor (Claude)", none: "nenhum (só detecta e conta)" }[mode()]}`,
      `Tabela FIPE: ${Object.keys(LocalId.prices.carros || {}).length} modelos`,
      `Último erro: ${diag.ultimoErro || "nenhum"}`,
    ].join("\n");
  }

  function openSettings() {
    const s = settings();
    $("diag").textContent = diagText();
    $("server").value = s.server; $("token").value = s.token; $("fast").checked = s.fast; $("gemini").value = s.gemini; $("modelo").value = s.modelo;
    $("setMsg").textContent = ""; $("setMsg").className = "msg";
    $("settings").showModal();
  }
  $("gear").addEventListener("click", openSettings);
  $("copyDiag").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(diagText()); $("setMsg").className = "msg ok"; $("setMsg").textContent = "Diagnóstico copiado."; }
    catch { $("setMsg").textContent = "Selecione o texto acima e copie."; }
  });
  $("setForm").addEventListener("submit", () => {
    const fastChanged = $("fast").checked !== settings().fast;
    store.set("sf.server", $("server").value.trim());
    store.set("sf.token", $("token").value);
    store.set("sf.fast", $("fast").checked ? "1" : "0");
    if ($("gemini").value.trim() !== settings().gemini) { geminiModel = ""; results.clear(); tracker = new Tracker(); }
    store.set("sf.gemini", $("gemini").value.trim());
    const modeloChanged = $("modelo").value.trim() !== settings().modelo;
    store.set("sf.modelo", $("modelo").value.trim());
    if (modeloChanged && running) {
      results.clear(); tracker = new Tracker();
      setupLocal().then(() => { toast(LocalId.ready ? "Modelo carregado" : "Modelo não carregado"); updateNotice(); });
    }
    if (fastChanged && running) cocoSsd.load({ base: detectorBase() }).then((m) => (model = m));
    setTimeout(updateNotice, 0);
  });
  $("test").addEventListener("click", async () => {
    const m = $("setMsg"), out = [];
    m.className = "msg"; m.textContent = "Testando…";
    let ok = true;
    const gkey = $("gemini").value.trim();
    if (gkey) {
      try {
        const m = await Gemini.pickModel(gkey);
        out.push(`Gemini OK (${m}).`);
        const b = await FipeClient.ping().catch(() => null);
        out.push(b ? "FIPE OK." : "FIPE não respondeu.");
      } catch (e) { ok = false; out.push(e.message === "Failed to fetch" ? "Não consegui acessar o Gemini." : e.message); }
      m.className = "msg " + (ok ? "ok" : "err"); m.textContent = out.join(" ");
      return;
    }
    const modelo = $("modelo").value.trim() || "modelo/";
    try {
      const r = await fetch((modelo.endsWith("/") ? modelo : modelo + "/") + "metadata.json");
      if (!r.ok) throw 0;
      const meta = await r.json();
      out.push(`Modelo OK: ${meta.labels.length} modelos de carro (${meta.labels.slice(0, 4).join(", ")}${meta.labels.length > 4 ? "…" : ""}).`);
      const semPreco = meta.labels.filter((l) => !/^(outro|fundo|nenhum)/i.test(l) && !(LocalId.prices.carros || {})[l]);
      if (semPreco.length) out.push("Sem preço na tabela: " + semPreco.join(", ") + ".");
    } catch { ok = false; out.push($("modelo").value.trim() ? "Não encontrei o modelo nesse link." : "Nenhum modelo configurado."); }
    const server = $("server").value.trim().replace(/\/+$/, "");
    if (server) {
      try {
        const r = await fetch(server + "/ping", { headers: { "x-app-token": $("token").value } });
        if (r.status === 401) throw new Error("Servidor: senha incorreta.");
        if (!r.ok) throw new Error("Servidor respondeu " + r.status + ".");
        out.push("Servidor OK.");
      } catch (e) { ok = false; out.push(e.message === "Failed to fetch" ? "Não consegui acessar o servidor." : e.message); }
    }
    m.className = "msg " + (ok ? "ok" : "err"); m.textContent = out.join(" ");
  });

  const liveText = () => {
    const n = diag.agora, v = diag.vistos.size;
    return `${n} ${n === 1 ? "carro" : "carros"} na tela · ${v} ${v === 1 ? "visto" : "vistos"}`;
  };
  function updateNotice() {
    const semModelo = mode() === "none";
    $("notice").classList.toggle("hidden", !semModelo || !running);
  }
  $("notice").addEventListener("click", openSettings);
  function toast(t) {
    $("badge").textContent = t.length > 40 ? t.slice(0, 40) + "…" : t;
    clearTimeout(toast.h);
    toast.h = setTimeout(() => { toast.h = 0; $("badge").textContent = liveText(); }, 4000);
  }

  if (location.hash === "#debug") window.__sf = { get tracker() { return tracker; }, get inflight() { return inflight; }, results, diag };
  $("start").addEventListener("click", start);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && running && video.paused) video.play().catch(() => {}); });
})();

