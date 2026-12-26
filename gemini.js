// Reconhecimento do modelo com o Gemini (Google), usando a chave gratuita do Google AI Studio.
// A chave fica só neste aparelho (localStorage) e vai direto para o Google.
(function () {
  const BASE = "https://generativelanguage.googleapis.com/v1beta";

  const PROMPT = `Você é um perito em identificação de automóveis do mercado brasileiro.
A imagem é o recorte de UM veículo tirado de um vídeo de celular (pode estar em movimento, de longe ou parcialmente encoberto).
Identifique fabricante, modelo, versão e faixa de anos com a maior precisão possível. Examine:
- logotipo e emblemas; nome do modelo e da versão escritos na tampa traseira ou laterais (ex.: "TSI", "Highline", "LTZ", "Turbo");
- desenho de faróis, lanternas e DRL; grade; para-choques; rodas; retrovisores; linha de cintura; coluna C;
- sinais de geração e de facelift para estimar os anos.
Use os nomes como aparecem na Tabela FIPE (fabricante "VW - VolksWagen", "GM - Chevrolet", "Fiat", "Toyota"; modelo "Onix", "T-Cross", "HB20", "Corolla Cross").
Em termos_fipe, liste palavras que provavelmente aparecem no nome da versão na FIPE (motor, câmbio, acabamento), ex.: ["1.0", "TSI", "Highline", "Aut."].
Se não houver um carro reconhecível, use carro=false. Se tiver dúvida, use confianca baixa.`;

  const S = (type, extra = {}) => ({ type, ...extra });
  const SCHEMA = S("OBJECT", {
    properties: {
      carro: S("BOOLEAN"), fabricante: S("STRING"), modelo: S("STRING"), versao_provavel: S("STRING"),
      ano_min: S("INTEGER"), ano_max: S("INTEGER"), ano_mais_provavel: S("INTEGER"),
      combustivel: S("STRING"), carroceria: S("STRING"), cor: S("STRING"),
      confianca: S("NUMBER"), pistas: S("STRING"),
      termos_fipe: S("ARRAY", { items: S("STRING") }),
      alternativas: S("ARRAY", { items: S("OBJECT", { properties: { fabricante: S("STRING"), modelo: S("STRING"), versao_provavel: S("STRING"), confianca: S("NUMBER") } }) }),
    },
    required: ["carro", "fabricante", "modelo", "confianca"],
  });

  let pausedUntil = 0, pauseMsg = "";

  async function call(key, path, body) {
    const r = await fetch(BASE + path, {
      method: body ? "POST" : "GET",
      headers: { "x-goog-api-key": key, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json().catch(() => ({}));
    if (r.ok) return data;
    const msg = (data.error && data.error.message) || "";
    if (r.status === 429) {
      const diario = /per ?day|daily|PerDay/i.test(msg);
      pausedUntil = Date.now() + (diario ? 30 * 60000 : 60000);
      pauseMsg = diario ? "Limite diário do Gemini atingido" : "Limite do Gemini: aguardando 1 min";
      const e = new Error(pauseMsg); e.limit = true; throw e;
    }
    if (r.status === 400 && /API key/i.test(msg)) throw new Error("Chave do Gemini inválida");
    if (r.status === 403) throw new Error("Chave do Gemini sem permissão");
    throw new Error(`Gemini ${r.status}: ${msg.slice(0, 120)}`);
  }

  // Escolhe o modelo "Flash" estável mais novo que a chave pode usar (ex.: gemini-2.5-flash).
  async function pickModel(key) {
    const cacheKey = "sf.geminiAuto";
    try {
      const c = JSON.parse(localStorage.getItem(cacheKey) || "null");
      if (c && c.k === key.slice(-6) && Date.now() - c.t < 3 * 86400000) return c.m;
    } catch {}
    const data = await call(key, "/models?pageSize=200");
    const ok = (data.models || []).filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"));
    const ver = (n) => parseFloat((n.match(/gemini-(\d+(?:\.\d+)?)/) || [])[1] || 0);
    const pick = (re) => ok.map((m) => m.name.replace(/^models\//, "")).filter((n) => re.test(n)).sort((a, b) => ver(b) - ver(a))[0];
    const m = pick(/^gemini-[\d.]+-flash$/) || pick(/^gemini-[\d.]+-flash(-latest|-\d+)?$/) || pick(/^gemini-.*flash(?!.*(image|tts|audio|live|embed))/) || "gemini-flash-latest";
    try { localStorage.setItem(cacheKey, JSON.stringify({ k: key.slice(-6), t: Date.now(), m })); } catch {}
    return m;
  }

  async function identify(key, model, jpegBase64) {
    const data = await call(key, `/models/${model}:generateContent`, {
      contents: [{ role: "user", parts: [{ inlineData: { mimeType: "image/jpeg", data: jpegBase64 } }, { text: PROMPT }] }],
      generationConfig: { responseMimeType: "application/json", responseSchema: SCHEMA, temperature: 0.2 },
    });
    const cand = data.candidates && data.candidates[0];
    const text = cand && cand.content && (cand.content.parts || []).map((p) => p.text || "").join("");
    if (!text) throw new Error("O Gemini não respondeu" + (cand && cand.finishReason ? ` (${cand.finishReason})` : ""));
    const r = JSON.parse(text);
    r.confianca = Math.max(0, Math.min(1, +r.confianca || 0));
    return r;
  }

  window.Gemini = {
    pickModel, identify,
    get paused() { return Date.now() < pausedUntil; },
    get pauseMsg() { return pauseMsg; },
  };
})();
