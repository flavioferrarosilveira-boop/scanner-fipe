// Servidor do Scanner FIPE (Cloudflare Worker).
// Guarda a chave da API da Anthropic longe do navegador, identifica o carro com o Claude
// e consulta a Tabela FIPE.
//
// Rotas:
//   POST /identify  { image: "<jpeg base64>" }  -> { carro, fipe }
//   GET  /years?marca=&modelo=                  -> anos disponíveis de um modelo
//   GET  /price?marca=&modelo=&ano=             -> valor FIPE de um modelo/ano
//
// Segredos (configurados pelo GitHub Actions ou `wrangler secret put`):
//   ANTHROPIC_API_KEY  chave da API da Anthropic
//   APP_TOKEN          senha que o app envia; impede que outras pessoas usem seu servidor
//   FIPE_TOKEN         (opcional) token gratuito da API FIPE da Parallelum, para mais consultas por dia
// Variável:
//   ALLOWED_ORIGIN     endereço do seu GitHub Pages, ex.: https://seu-usuario.github.io

import Anthropic from "@anthropic-ai/sdk";
import { lookupFipe, priceFor, yearsFor } from "./fipe.js";

const MODEL = "claude-opus-5-5";

const SYSTEM = `Você é um perito em identificação de automóveis do mercado brasileiro.
Recebe o recorte de UM veículo tirado de um vídeo de celular (pode estar em movimento, de longe ou parcialmente encoberto).
Identifique fabricante, modelo, versão e faixa de anos com a maior precisão possível. Examine:
- logotipo e emblemas; nome do modelo e da versão escritos na tampa traseira ou laterais (ex.: "TSI", "Highline", "LTZ", "Turbo", "200 TSI");
- desenho de faróis, lanternas e DRL de LED; grade; para-choques; rodas; retrovisores; linha de cintura; coluna C;
- sinais de geração e de facelift para estimar os anos.
Use os nomes como aparecem na Tabela FIPE (ex.: fabricante "VW - VolksWagen", "GM - Chevrolet", "Fiat", "Toyota"; modelo "Onix", "T-Cross", "HB20", "Corolla Cross").
Em termos_fipe, liste palavras que provavelmente aparecem no nome da versão na FIPE (motor, câmbio, acabamento), ex.: ["1.0", "TSI", "Highline", "Aut."].
Se não houver um carro reconhecível, responda carro=false. Não invente: se a confiança for baixa, diga isso no campo confianca.`;

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["carro", "fabricante", "modelo", "versao_provavel", "ano_min", "ano_max", "ano_mais_provavel", "combustivel", "carroceria", "cor", "confianca", "pistas", "termos_fipe", "alternativas"],
  properties: {
    carro: { type: "boolean" },
    fabricante: { type: "string" },
    modelo: { type: "string" },
    versao_provavel: { type: "string" },
    ano_min: { type: "integer" },
    ano_max: { type: "integer" },
    ano_mais_provavel: { type: "integer" },
    combustivel: { type: "string" },
    carroceria: { type: "string" },
    cor: { type: "string" },
    confianca: { type: "number" },
    pistas: { type: "string" },
    termos_fipe: { type: "array", items: { type: "string" } },
    alternativas: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["fabricante", "modelo", "versao_provavel", "confianca"],
        properties: {
          fabricante: { type: "string" },
          modelo: { type: "string" },
          versao_provavel: { type: "string" },
          confianca: { type: "number" },
        },
      },
    },
  },
};

function cors(env, req) {
  const origin = req.headers.get("origin") || "";
  const allowed = (env.ALLOWED_ORIGIN || "*").split(",").map((s) => s.trim());
  const ok = allowed.includes("*") || allowed.includes(origin);
  return {
    "access-control-allow-origin": ok ? origin || "*" : allowed[0],
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type, x-app-token",
    "access-control-max-age": "86400",
    vary: "origin",
  };
}

const json = (data, status, headers) =>
  new Response(JSON.stringify(data), { status, headers: { ...headers, "content-type": "application/json; charset=utf-8" } });

async function identify(image, env) {
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  // fallbacks: se o modelo recusar a imagem por engano, a API tenta de novo com outro modelo.
  const res = await client.beta.messages.create({
    model: MODEL,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    max_tokens: 4000,
    system: SYSTEM,
    thinking: { type: "adaptive" },
    output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } },
    messages: [
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: image } },
          { type: "text", text: "Identifique este veículo." },
        ],
      },
    ],
  });
  if (res.stop_reason === "refusal") throw new Error("O modelo recusou analisar a imagem");
  const text = res.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  return JSON.parse(text);
}

export default {
  async fetch(req, env, ctx) {
    const h = cors(env, req);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });

    const url = new URL(req.url);
    if (url.pathname === "/") return json({ ok: true, app: "scanner-fipe" }, 200, h);

    if (env.APP_TOKEN && req.headers.get("x-app-token") !== env.APP_TOKEN) {
      return json({ erro: "Senha do app incorreta" }, 401, h);
    }

    if (url.pathname === "/ping") return json({ ok: true }, 200, h);

    try {
      if (url.pathname === "/identify" && req.method === "POST") {
        const { image } = await req.json();
        if (!image || typeof image !== "string" || image.length > 6_000_000) {
          return json({ erro: "Imagem ausente ou grande demais" }, 400, h);
        }
        const carro = await identify(image, env);
        if (!carro.carro) return json({ carro }, 200, h);
        let fipe;
        try {
          fipe = await lookupFipe(carro, env, ctx);
        } catch (e) {
          fipe = { erro: String(e.message || e) };
        }
        return json({ carro, fipe }, 200, h);
      }

      if (url.pathname === "/years") {
        const p = url.searchParams;
        return json(await yearsFor(p.get("marca"), p.get("modelo"), env, ctx), 200, h);
      }

      if (url.pathname === "/price") {
        const p = url.searchParams;
        return json(await priceFor({ marca: p.get("marca"), modelo: p.get("modelo"), ano: p.get("ano") }, env, ctx), 200, h);
      }

      return json({ erro: "Rota não encontrada" }, 404, h);
    } catch (e) {
      const status = e && e.status === 429 ? 429 : 500;
      return json({ erro: String((e && e.message) || e) }, status, h);
    }
  },
};
