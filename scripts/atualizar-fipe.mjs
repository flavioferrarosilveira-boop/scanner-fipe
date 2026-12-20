// Monta dados/fipe.json com os preços FIPE dos carros listados em dados/carros.json.
// Roda no GitHub uma vez por mês (ação "Atualizar tabela FIPE"), assim o app no celular
// não precisa consultar nenhuma API: ele só lê este arquivo.
//
// Uso: node scripts/atualizar-fipe.mjs ["Chevrolet Onix" "Fiat Strada" ...]
// Sem nomes, atualiza todos. Fonte: API gratuita https://fipe.parallelum.com.br (500 consultas/dia).
// Com a variável FIPE_TOKEN (token gratuito da Parallelum), o limite é maior.

import { readFile, writeFile } from "node:fs/promises";
import { norm, parsePrice } from "../worker/src/fipe.js";

const BASE = "https://fipe.parallelum.com.br/api/v2/cars";
const ANOS = 9;            // quantos anos-modelo para trás, além do 0 km
const PAUSA_MS = 1300;     // a API aceita 50 consultas por minuto
const ARQ_CARROS = new URL("../dados/carros.json", import.meta.url);
const ARQ_FIPE = new URL("../dados/fipe.json", import.meta.url);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let consultas = 0;

class Limite extends Error {}

async function get(path) {
  await sleep(PAUSA_MS);
  consultas++;
  const headers = { accept: "application/json" };
  if (process.env.FIPE_TOKEN) headers["X-Subscription-Token"] = process.env.FIPE_TOKEN;
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    const r = await fetch(BASE + path, { headers });
    if (r.ok) return r.json();
    if (r.status === 429) {
      if (r.headers.get("x-ratelimit-remaining") === "0") throw new Limite("Limite diário da API FIPE atingido");
      await sleep(15000);
      continue;
    }
    throw new Error(`FIPE respondeu ${r.status} em ${path}`);
  }
  throw new Limite("A API FIPE continua recusando consultas");
}

const tokens = (s) => norm(s).split(" ").filter(Boolean);

// Escolhe a versão de referência: o nome precisa começar pelo modelo; os termos desempatam.
export function escolherVersao(models, cfg) {
  const base = tokens(cfg.modelo);
  const fora = (cfg.excluir || []).map((t) => norm(t));
  const termos = (cfg.termos || []).map((t) => norm(t));
  const cands = models
    .map((m) => ({ ...m, t: tokens(m.name) }))
    .filter((m) => base.every((b, i) => m.t[i] === b))
    .filter((m) => !fora.some((f) => tokens(f).every((x) => m.t.slice(base.length).includes(x))))
    .map((m) => ({ ...m, pontos: termos.filter((t) => tokens(t).every((x) => m.t.includes(x))).length * 10 - m.t.length }));
  cands.sort((a, b) => b.pontos - a.pontos);
  return cands;
}

async function main() {
  const { carros } = JSON.parse(await readFile(ARQ_CARROS, "utf8"));
  let saida = { atualizado: null, fonte: "Tabela FIPE via fipe.parallelum.com.br", carros: {} };
  try { saida = JSON.parse(await readFile(ARQ_FIPE, "utf8")); } catch {}

  const pedidos = process.argv.slice(2);
  const nomes = Object.keys(carros).filter((n) => !pedidos.length || pedidos.includes(n));
  // Atualiza primeiro os mais antigos, para que um dia sem consultas suficientes não deixe sempre os mesmos para trás.
  nomes.sort((a, b) => String(saida.carros[a]?.atualizado || "").localeCompare(String(saida.carros[b]?.atualizado || "")));

  const marcas = await get("/brands");
  const modelosPorMarca = new Map();
  const anoAtual = new Date().getFullYear();
  const falhas = [];

  for (const nome of nomes) {
    const cfg = carros[nome];
    try {
      const marca = marcas.find((m) => norm(m.name) === norm(cfg.marca));
      if (!marca) throw new Error(`marca "${cfg.marca}" não existe na FIPE`);
      if (!modelosPorMarca.has(marca.code)) modelosPorMarca.set(marca.code, await get(`/brands/${marca.code}/models`));
      const cands = escolherVersao(modelosPorMarca.get(marca.code), cfg);
      if (!cands.length) throw new Error(`modelo "${cfg.modelo}" não encontrado em ${marca.name}`);

      // Entre as versões mais parecidas com os termos, usa a que cobre mais anos recentes
      // (uma versão que durou pouco daria uma faixa FIPE curta demais).
      let versao = null, anos = [];
      const melhores = cands.filter((c) => c.pontos >= cands[0].pontos - 20).slice(0, 4);
      for (const c of melhores.length > 1 ? melhores : cands.slice(0, 5)) {
        const ys = await get(`/brands/${marca.code}/models/${c.code}/years`);
        const recentes = ys.filter((y) => { const a = parseInt(y.code); return a === 32000 || a >= anoAtual - ANOS; });
        // Prefere quem ainda é vendido (tem valor de 0 km), depois quem cobre mais anos.
        const nota = (l) => l.length + (l.some((y) => parseInt(y.code) === 32000) ? 20 : 0);
        if (nota(recentes) > nota(anos)) { versao = c; anos = recentes; }
        if (melhores.length <= 1 && recentes.length) break;
      }
      if (!versao) throw new Error("nenhuma versão com anos recentes");

      const precos = [];
      let ref = null, codigo = null;
      for (const y of anos) {
        const p = await get(`/brands/${marca.code}/models/${versao.code}/years/${y.code}`);
        ref = p.referenceMonth || ref; codigo = p.codeFipe || codigo;
        precos.push({ ano: p.modelYear === 32000 ? "0 km" : p.modelYear, combustivel: p.fuel, valor: parsePrice(p.price) });
      }
      const zero = precos.find((p) => p.ano === "0 km");
      saida.carros[nome] = {
        marca: marca.name,
        versao: versao.name,
        codigo_fipe: codigo,
        mes_referencia: ref,
        zero_km: zero ? zero.valor : null,
        anos: precos.filter((p) => p.ano !== "0 km").sort((a, b) => b.ano - a.ano),
        outras_versoes: cands.slice(0, 8).filter((c) => c.code !== versao.code).map((c) => c.name),
        atualizado: new Date().toISOString().slice(0, 10),
      };
      console.log(`ok  ${nome}: ${versao.name} (${precos.length} preços)`);
    } catch (e) {
      if (e instanceof Limite) { console.log(`Parei: ${e.message}. Os demais continuam com os valores anteriores.`); falhas.push(...nomes.slice(nomes.indexOf(nome))); break; }
      console.log(`ERRO ${nome}: ${e.message}`);
      falhas.push(nome);
    }
  }

  // Remove carros que saíram da lista.
  for (const n of Object.keys(saida.carros)) if (!carros[n]) delete saida.carros[n];
  saida.atualizado = new Date().toISOString().slice(0, 10);
  await writeFile(ARQ_FIPE, JSON.stringify(saida, null, 1) + "\n");
  console.log(`\n${consultas} consultas. ${nomes.length - falhas.length} de ${nomes.length} atualizados.`);
  if (falhas.length) console.log("Sem atualizar: " + falhas.join(", "));
}

if (import.meta.url === `file://${process.argv[1]}`) main();
