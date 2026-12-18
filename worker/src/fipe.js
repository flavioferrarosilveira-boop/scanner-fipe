// Consulta à Tabela FIPE pela API pública da Parallelum (https://deividfortuna.github.io/fipe/v2/).
// Sem token a API permite poucas consultas por dia; com FIPE_TOKEN (grátis no site) o limite sobe.

const BASE = "https://fipe.parallelum.com.br/api/v2/cars";

// Normaliza texto: minúsculas, sem acentos, só letras/números/ponto.
export function norm(s) {
  return String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/volkswagen|volks wagen/g, "vw volkswagen")
    .replace(/chevrolet/g, "chevrolet gm")
    .replace(/mercedes[- ]?benz/g, "mercedes benz")
    .replace(/[^a-z0-9.]+/g, " ")
    .trim();
}
const tokens = (s) => norm(s).split(" ").filter(Boolean);

// Escolhe a marca da FIPE que melhor corresponde ao fabricante identificado.
export function pickBrand(brands, fabricante) {
  const want = tokens(fabricante);
  let best = null, bestScore = 0;
  for (const b of brands) {
    const have = new Set(tokens(b.name));
    const score = want.filter((t) => have.has(t)).length / Math.max(1, want.length);
    if (score > bestScore) { best = b; bestScore = score; }
  }
  return bestScore > 0 ? best : null;
}

// Pontua os modelos da FIPE: o nome do modelo precisa bater; a versão desempata.
export function rankModels(models, modelo, versao, palavras = []) {
  const mTok = tokens(modelo);
  const vTok = [...new Set([...tokens(versao), ...palavras.flatMap(tokens)])].filter((t) => !mTok.includes(t));
  const out = [];
  for (const m of models) {
    const name = tokens(m.name);
    const set = new Set(name);
    // O primeiro termo da FIPE costuma ser o nome do modelo (ex.: "T-Cross Highline 1.4 TSI").
    const modelHits = mTok.filter((t) => set.has(t) || name.join("").startsWith(t.replace(/\s/g, ""))).length;
    if (!modelHits) continue;
    const first = mTok.length && (name[0] === mTok[0] || name.join("").startsWith(mTok.join(""))) ? 2 : 0;
    const verHits = vTok.filter((t) => set.has(t)).length;
    const extra = name.length - modelHits - verHits; // penaliza nomes com muito texto não correspondido
    out.push({ ...m, score: modelHits * 3 + first + verHits * 2 - extra * 0.15 });
  }
  return out.sort((a, b) => b.score - a.score);
}

// Escolhe o ano/combustível. Códigos FIPE: "2021-1" (gasolina/flex), "2021-3" (diesel), "32000-x" (zero km).
export function pickYear(years, ano, combustivel) {
  const fuel = /diesel/i.test(combustivel || "") ? "3" : /el[eé]tric/i.test(combustivel || "") ? "4" : "1";
  const parsed = years.map((y) => {
    const [a, f] = String(y.code).split("-");
    return { ...y, ano: +a, fuel: f };
  });
  const target = +ano || 0;
  let best = null, bestD = Infinity;
  for (const y of parsed) {
    const yr = y.ano === 32000 ? new Date().getFullYear() + 1 : y.ano;
    const d = Math.abs(yr - target) * 10 + (y.fuel === fuel ? 0 : 5);
    if (d < bestD) { best = y; bestD = d; }
  }
  return best;
}

export function parsePrice(s) {
  if (typeof s === "number") return s;
  const n = String(s || "").replace(/[^\d,]/g, "").replace(",", ".");
  return n ? Math.round(parseFloat(n)) : null;
}

async function get(path, env, ctx) {
  const url = BASE + path;
  const cache = caches.default;
  const key = new Request(url);
  const hit = await cache.match(key);
  if (hit) return hit.json();
  const headers = { accept: "application/json" };
  if (env.FIPE_TOKEN) headers["X-Subscription-Token"] = env.FIPE_TOKEN;
  const r = await fetch(url, { headers });
  if (!r.ok) throw new Error(`FIPE respondeu ${r.status} em ${path}`);
  const body = await r.text();
  // Listas de marcas/modelos/anos mudam pouco: guarda por 1 dia. Preços: 6 horas.
  const ttl = /\/years\/[^/]+$/.test(path) ? 21600 : 86400;
  ctx.waitUntil(cache.put(key, new Response(body, { headers: { "content-type": "application/json", "cache-control": `max-age=${ttl}` } })));
  return JSON.parse(body);
}

// Busca o valor FIPE do carro identificado. Devolve o melhor resultado e algumas alternativas.
export async function lookupFipe(car, env, ctx) {
  const brands = await get("/brands", env, ctx);
  const brand = pickBrand(brands, car.fabricante);
  if (!brand) return { erro: `Marca "${car.fabricante}" não encontrada na FIPE` };

  const models = await get(`/brands/${brand.code}/models`, env, ctx);
  const ranked = rankModels(models, car.modelo, car.versao_provavel, car.termos_fipe || []);
  if (!ranked.length) return { erro: `Modelo "${car.modelo}" não encontrado na FIPE`, marca: brand.name };

  // Testa os melhores candidatos até achar um que tenha o ano estimado.
  const ano = car.ano_mais_provavel;
  let chosen = null, year = null;
  for (const m of ranked.slice(0, 4)) {
    const years = await get(`/brands/${brand.code}/models/${m.code}/years`, env, ctx);
    const y = pickYear(years, ano, car.combustivel);
    if (y && (!chosen || (Math.abs(y.ano - ano) < Math.abs(year.ano - ano)))) { chosen = m; year = y; }
    if (y && y.ano === ano) break;
  }
  if (!chosen) return { erro: "Nenhum ano disponível na FIPE para este modelo", marca: brand.name };

  const p = await get(`/brands/${brand.code}/models/${chosen.code}/years/${year.code}`, env, ctx);
  return {
    marca: p.brand || brand.name,
    modelo: p.model || chosen.name,
    ano: p.modelYear || year.ano,
    combustivel: p.fuel,
    codigo_fipe: p.codeFipe,
    mes_referencia: p.referenceMonth,
    valor: parsePrice(p.price),
    valor_texto: p.price,
    alternativas: ranked.slice(0, 6).filter((m) => m.code !== chosen.code).map((m) => ({ codigo: m.code, nome: m.name })),
    ids: { marca: brand.code, modelo: chosen.code, ano: year.code },
  };
}

// Consulta direta quando o usuário escolhe outra versão/ano no app.
export async function priceFor(ids, env, ctx) {
  const p = await get(`/brands/${ids.marca}/models/${ids.modelo}/years/${ids.ano}`, env, ctx);
  return { marca: p.brand, modelo: p.model, ano: p.modelYear, combustivel: p.fuel, codigo_fipe: p.codeFipe, mes_referencia: p.referenceMonth, valor: parsePrice(p.price), valor_texto: p.price, ids };
}

export async function yearsFor(marca, modelo, env, ctx) {
  return get(`/brands/${marca}/models/${modelo}/years`, env, ctx);
}
