# Scanner FIPE

Aponte a câmera do iPhone para a rua e veja, em cima de cada carro, o **modelo** e o **valor da Tabela FIPE**, ao vivo.

- O celular encontra e acompanha os carros no vídeo em tempo real (TensorFlow.js, roda no próprio aparelho).
- Cada carro novo é recortado e enviado **uma vez** ao Claude, que identifica fabricante, modelo, versão e ano.
- O servidor busca o valor na Tabela FIPE (API pública da Parallelum) e devolve tudo para a tela.
- Toque num carro para ver os detalhes, trocar o ano ou a versão e ver o código FIPE.

```
iPhone (GitHub Pages)                      Cloudflare Worker                 Serviços
câmera → detector de carros → rastreio  →  /identify  ── foto do carro ──→  Claude (Anthropic)
         caixas e preços na tela        ←             ── marca/modelo ──→  Tabela FIPE
```

## O que você precisa

| Item | Custo | Para quê |
|---|---|---|
| Conta no GitHub | grátis | hospedar o app (GitHub Pages) |
| Conta na Cloudflare | grátis | rodar o servidor que guarda sua chave |
| Chave da API da Anthropic | paga por uso (centavos por carro) | reconhecer os carros |

A chave da API é cobrada separadamente da assinatura do app Claude. Crie em https://console.anthropic.com → **API Keys**.

## Instalação (uma vez só, uns 15 minutos)

### 1. Cloudflare
1. Crie uma conta em https://dash.cloudflare.com.
2. Anote o **Account ID** (aparece no menu à direita em *Workers & Pages*).
3. Em *My Profile → API Tokens → Create Token*, use o modelo **Edit Cloudflare Workers** e copie o token.

### 2. Segredos no GitHub
No repositório: **Settings → Secrets and variables → Actions → New repository secret**. Crie:

| Nome | Valor |
|---|---|
| `CLOUDFLARE_API_TOKEN` | o token do passo 1 |
| `CLOUDFLARE_ACCOUNT_ID` | o Account ID do passo 1 |
| `ANTHROPIC_API_KEY` | sua chave da API da Anthropic |
| `APP_TOKEN` | uma senha que você inventa (ex.: `fusca-azul-1974`). O app pede essa senha, assim só você usa o servidor. |

### 3. Ligar o GitHub Pages
**Settings → Pages → Build and deployment → Source: GitHub Actions**.

### 4. Publicar
Na aba **Actions**, rode **Publicar servidor no Cloudflare** e depois **Publicar app no GitHub Pages** (botão *Run workflow*).
Depois disso, toda mudança enviada para a branch `main` publica sozinha.

O endereço do servidor aparece no log do primeiro workflow, algo como `https://scanner-fipe.SEU-NOME.workers.dev`.
Opcional: salve esse endereço como **variável** `WORKER_URL` (mesma tela dos segredos, aba *Variables*) e rode o workflow do app de novo, assim ele já vem preenchido.

### 5. No iPhone
1. Abra `https://SEU-USUARIO.github.io/NOME-DO-REPOSITORIO/` no **Safari**.
2. Toque em **Compartilhar → Adicionar à Tela de Início** para ficar com ícone de app.
3. Abra, toque em **Ligar câmera** e permita a câmera.
4. Na engrenagem, cole o endereço do servidor e a senha (`APP_TOKEN`). Toque em **Testar conexão** e **Salvar**.

## Dicas de uso
- Funciona melhor com o carro ocupando pelo menos 1/6 da largura da tela. Se aparecer **Aproxime**, chegue mais perto.
- Traseiras com o nome do modelo e da versão dão a identificação mais precisa.
- Se a confiança vier baixa, o app tenta de novo sozinho quando o carro aparece maior.
- O ano é uma estimativa pela geração do carro. Ajuste o ano na ficha do carro para ver o valor certo.
- Confira sempre o valor em https://veiculos.fipe.org.br antes de negociar.

## Custos e limites
- Cada carro novo na tela gera **uma** consulta ao Claude (modelo Claude Opus 5.5). O mesmo carro não é consultado de novo enquanto aparece.
- A API FIPE da Parallelum é gratuita, com limite diário de consultas. Se precisar de mais, crie um token gratuito seguindo a documentação da API (https://deividfortuna.github.io/fipe/v2/) e adicione no Cloudflare: *Workers & Pages → scanner-fipe → Settings → Variables and Secrets → Add*, nome `FIPE_TOKEN`, tipo *Secret*. O servidor guarda as respostas da FIPE em cache para economizar consultas.

## Estrutura
```
index.html, app.js, tracker.js, style.css   app da câmera (GitHub Pages)
config.js                                   endereço padrão do servidor
worker/src/index.js                          servidor: identificação com o Claude
worker/src/fipe.js                           servidor: busca na Tabela FIPE
worker/test/                                 testes da busca FIPE (npm test)
.github/workflows/                           publicação automática
```
