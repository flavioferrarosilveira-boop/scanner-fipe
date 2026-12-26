// Consulta à Tabela FIPE direto do celular, pela API gratuita da Parallelum
// (https://fipe.parallelum.com.br, 500 consultas por dia por aparelho, sem chave).
// Usa a mesma lógica de escolha de marca/modelo/ano do servidor (worker/src/fipe.js).
import { pickBrand, rankModels, pickYear, parsePrice } from "./worker/src/fipe.js";

const BASE = "https://fipe.parallelum.com.br/api/v2/cars";
const DIA = 86400000;

// Guarda respostas no aparelho: listas de marcas/modelos/anos por 7 dias, preços por 1 dia.
async function get(path) {
  const ttl = /\/years\/[^/]+$/.test(path) ? DIA : 7 * DIA;
  const key = "fipe:" + path;
  try {
    const hit = JSON.parse(localStorage.getItem(key) || "null");
    if (hit && Date.now() - hit.t < ttl) return hit.d;
  } catch {}
  const r = await fetch(BASE + path, { headers: { accept: "application/json" } });
  if (r.status === 429) throw new Error("Limite diário da consulta FIPE atingido. Tente amanhã.");
  if (!r.ok) throw new Error(`FIPE respondeu ${r.status}`);
  const d = await r.json();
  try { localStorage.setItem(key, JSON.stringify({ t: Date.now(), d })); } catch {}
  return d;
}

function shape(p, ids) {
  return {
    marca: p.brand, modelo: p.model, ano: p.modelYear, combustivel: p.fuel,
    codigo_fipe: p.codeFipe, mes_referencia: p.referenceMonth,
    valor: parsePrice(p.price), valor_texto: p.price, ids,
  };
}

// Valor de 0 km da mesma versão, se ela ainda é vendida (código de ano 32000).
async function zeroKm(marca, modelo, years) {
  const z = years.find((y) => String(y.code).startsWith("32000"));
  if (!z) return null;
  const p = await get(`/brands/${marca}/models/${modelo}/years/${z.code}`);
  return parsePrice(p.price);
}

async function lookup(car) {
  const brands = await get("/brands");
  const brand = pickBrand(brands, car.fabricante);
  if (!brand) return { erro: `Marca "${car.fabricante}" não encontrada na FIPE` };
  const models = await get(`/brands/${brand.code}/models`);
  const ranked = rankModels(models, car.modelo, car.versao_provavel, car.termos_fipe || []);
  if (!ranked.length) return { erro: `Modelo "${car.modelo}" não encontrado na FIPE`, marca: brand.name };

  const ano = car.ano_mais_provavel;
  let chosen = null, year = null, years = null;
  for (const m of ranked.slice(0, 3)) {
    const ys = await get(`/brands/${brand.code}/models/${m.code}/years`);
    const y = pickYear(ys, ano, car.combustivel);
    if (y && (!chosen || Math.abs(y.ano - ano) < Math.abs(year.ano - ano))) { chosen = m; year = y; years = ys; }
    if (y && y.ano === ano) break;
  }
  if (!chosen) return { erro: "Nenhum ano disponível na FIPE para este modelo", marca: brand.name };

  const ids = { marca: brand.code, modelo: chosen.code, ano: year.code };
  const p = await get(`/brands/${brand.code}/models/${chosen.code}/years/${year.code}`);
  const out = shape(p, ids);
  out.zero_km = await zeroKm(brand.code, chosen.code, years).catch(() => null);
  out.alternativas = ranked.slice(0, 6).filter((m) => m.code !== chosen.code).map((m) => ({ codigo: m.code, nome: m.name }));
  return out;
}

async function years(marca, modelo) {
  return get(`/brands/${marca}/models/${modelo}/years`);
}

async function price(ids) {
  const p = await get(`/brands/${ids.marca}/models/${ids.modelo}/years/${ids.ano}`);
  const out = shape(p, ids);
  out.zero_km = await zeroKm(ids.marca, ids.modelo, await years(ids.marca, ids.modelo)).catch(() => null);
  return out;
}

window.FipeClient = { lookup, years, price, ping: () => get("/brands").then(() => true) };
