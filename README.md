# Scanner FIPE

Aponte a câmera do iPhone para a rua e veja, em cima de cada carro, uma etiqueta com o **modelo**, o **valor FIPE** e o **preço de 0 km**, ao vivo, sem tirar foto.

App: https://flavioferrarosilveira-boop.github.io/scanner-fipe/

Há três jeitos de reconhecer o modelo. O app usa o primeiro que estiver configurado:

| | Gemini (recomendado) | Teachable Machine | Servidor com Claude |
|---|---|---|---|
| Custo | grátis (cota diária do Google) | grátis | pago por uso |
| Reconhece | quase qualquer carro | só os modelos que você treinar | quase qualquer carro |
| Preço | FIPE consultada na hora, qualquer modelo | tabela mensal de 30 modelos | FIPE consultada na hora |
| Configuração | colar uma chave | treinar com fotos | Cloudflare + chave paga |

## Jeito 1: Gemini, grátis (recomendado)

```
iPhone (GitHub Pages)
câmera → detector de carros (no aparelho) → recorte de cada carro → Gemini (Google) → "Toyota Hilux SRV 2018"
                                                                         ↓
                                         API gratuita da FIPE (direto do celular) → valor FIPE e 0 km
```

1. Entre em https://aistudio.google.com com sua conta Google e toque em **Get API key → Create API key**. Copie a chave. Não pede cartão.
2. Abra o app no **Safari** do iPhone e toque em **Compartilhar → Adicionar à Tela de Início**.
3. Abra o app, toque em **Ligar câmera** e permita a câmera.
4. Toque na engrenagem, cole a chave em **Chave do Gemini**, toque em **Testar** e depois em **Salvar**.

Pronto: aponte para os carros. Cada carro novo é enviado **uma vez** ao Gemini. Em poucos segundos aparece a etiqueta com o modelo, o ano provável, o valor FIPE e o 0 km. Toque no carro para trocar o ano ou a versão.

**Bom saber**
- A cota gratuita do Gemini tem limite por minuto e por dia. Se passar, o app avisa no topo e espera.
- No plano gratuito, o Google pode usar as imagens enviadas para melhorar os produtos dele.
- A chave fica só no seu iPhone. Para mais segurança, em https://console.cloud.google.com/apis/credentials você pode restringir a chave ao site `flavioferrarosilveira-boop.github.io`.
- A API gratuita da FIPE permite 500 consultas por dia por aparelho (umas 150 carros). O app guarda as respostas para economizar.
- O ano é uma estimativa pela aparência. Confira sempre em https://veiculos.fipe.org.br antes de negociar.

## Jeito 2: Teachable Machine, sem nenhuma API

```
iPhone (GitHub Pages)
câmera → detector de carros → recorte → seu modelo do Teachable Machine → "Chevrolet Onix"
                                                       ↓
                                 dados/fipe.json (atualizado todo mês pelo GitHub) → 0 km e FIPE por ano
```

### 1. Ligar o site
No repositório: **Settings → Pages → Build and deployment → Source: Deploy from a branch → Branch: main / (root) → Save**.
Em um ou dois minutos o site está no ar, e toda mudança na branch `main` (inclusive a tabela FIPE mensal) é publicada sozinha.
O app fica em `https://SEU-USUARIO.github.io/scanner-fipe/`.

### 2. Juntar as fotos
Para cada modelo que você quer reconhecer, junte **50 a 100 fotos** do carro:
- de frente, de trás, de lado e em 3/4, de cores diferentes, de dia e de noite;
- fotos da rua, do estacionamento ou de anúncios (OLX, Webmotors) servem;
- o carro deve ocupar quase toda a foto. Corte o excesso de fundo.

Junte também uma classe **Outro** com umas 100 fotos de carros que **não** estão na sua lista. Ela evita que o app chame qualquer carro desconhecido de Onix.

### 3. Treinar no Teachable Machine
1. Abra https://teachablemachine.withgoogle.com → **Get Started → Image Project → Standard image model**.
2. Crie uma classe para cada modelo. **O nome da classe tem que ser igual ao da lista abaixo** (é assim que o app acha o preço). Ex.: `Chevrolet Onix`, `Fiat Strada`, `Outro`.
3. Em cada classe, toque em **Upload** e envie as fotos.
4. Toque em **Train Model** e espere terminar (alguns minutos).
5. Toque em **Export Model → Tensorflow.js → Upload (shareable link) → Upload my model** e copie o link (algo como `https://teachablemachine.withgoogle.com/models/AbC123xyz/`).

### 4. Usar no iPhone
Sem modelo treinado, o app já **encontra e conta** os carros (o contador fica no topo), mas não sabe o modelo nem o preço. Para isso, faça os passos 2 e 3.

1. Abra o app no **Safari** e toque em **Compartilhar → Adicionar à Tela de Início**.
2. Toque em **Ligar câmera** e permita a câmera.
3. Na engrenagem, abra **Treinar meu próprio reconhecedor**, cole o link em **Link do modelo**, toque em **Testar** e **Salvar**. Deixe a **Chave do Gemini** vazia: se ela estiver preenchida, o app usa o Gemini.

Para não precisar colar o link, coloque-o em `config.js` (campo `modelo`). Ou baixe o modelo (*Export Model → Download*) e envie os três arquivos (`model.json`, `metadata.json`, `weights.bin`) para uma pasta `modelo/` no repositório.

### Modelos com preço na tabela
Estes 30 já vêm configurados em `dados/carros.json`:

Chevrolet Onix, Chevrolet Onix Plus, Chevrolet Tracker, Chevrolet S10, Chevrolet Spin, Fiat Strada, Fiat Argo, Fiat Mobi, Fiat Cronos, Fiat Pulse, Fiat Fastback, Fiat Toro, Volkswagen Polo, Volkswagen Virtus, Volkswagen T-Cross, Volkswagen Nivus, Volkswagen Saveiro, Hyundai HB20, Hyundai Creta, Renault Kwid, Renault Duster, Toyota Corolla, Toyota Corolla Cross, Toyota Hilux, Toyota Yaris, Jeep Renegade, Jeep Compass, Nissan Kicks, Honda HR-V, BYD Dolphin Mini

Você não precisa treinar todos: comece pelos que mais vê na rua.

**Para incluir outro modelo:** adicione uma linha em `dados/carros.json` (copie uma existente e troque marca, modelo e termos da versão) e rode a ação **Atualizar tabela FIPE** na aba Actions.

### Sobre os preços
- **Preço de fábrica** = valor de **0 km** na Tabela FIPE. Se o carro saiu de linha, aparece "fora de linha".
- **FIPE** = a faixa de valores dos últimos anos. Pela imagem não dá para saber o ano, então toque no carro para ver o valor de cada ano.
- Os valores são de **uma versão de referência** de cada modelo (ex.: Onix LT 1.0 Turbo automático). Outras versões custam mais ou menos. A ficha do carro mostra qual versão foi usada.
- A tabela é atualizada sozinha **todo dia 5** pela ação **Atualizar tabela FIPE**, com a API gratuita da Parallelum (500 consultas por dia, o bastante para uns 35 modelos). Se faltar consulta num dia, o resto é atualizado na próxima execução.
- Confira sempre em https://veiculos.fipe.org.br antes de negociar.

---

## Jeito 3: servidor com Claude (pago)

Se quiser que o app reconheça qualquer carro sem treinar nada, dá para ligar o servidor com o Claude. É pago por uso na API da Anthropic.

### O que você precisa

| Item | Custo | Para quê |
|---|---|---|
| Conta no GitHub | grátis | hospedar o app (GitHub Pages) |
| Conta na Cloudflare | grátis | rodar o servidor que guarda sua chave |
| Chave da API da Anthropic | paga por uso (centavos por carro) | reconhecer os carros |

A chave da API é cobrada separadamente da assinatura do app Claude. Crie em https://console.anthropic.com → **API Keys**.

### Instalação (uma vez só, uns 15 minutos)

#### 1. Cloudflare
1. Crie uma conta em https://dash.cloudflare.com.
2. Anote o **Account ID** (aparece no menu à direita em *Workers & Pages*).
3. Em *My Profile → API Tokens → Create Token*, use o modelo **Edit Cloudflare Workers** e copie o token.

#### 2. Segredos no GitHub
No repositório: **Settings → Secrets and variables → Actions → New repository secret**. Crie:

| Nome | Valor |
|---|---|
| `CLOUDFLARE_API_TOKEN` | o token do passo 1 |
| `CLOUDFLARE_ACCOUNT_ID` | o Account ID do passo 1 |
| `ANTHROPIC_API_KEY` | sua chave da API da Anthropic |
| `APP_TOKEN` | uma senha que você inventa (ex.: `fusca-azul-1974`). O app pede essa senha, assim só você usa o servidor. |

#### 3. Ligar o GitHub Pages
Se ainda não ligou: **Settings → Pages → Deploy from a branch → main / (root)**.

#### 4. Publicar
Na aba **Actions**, rode **Publicar servidor no Cloudflare** (botão *Run workflow*).
Depois disso, toda mudança enviada para a branch `main` publica sozinha.

O endereço do servidor aparece no log do primeiro workflow, algo como `https://scanner-fipe.SEU-NOME.workers.dev`.
Opcional: salve esse endereço como **variável** `WORKER_URL` (mesma tela dos segredos, aba *Variables*) e rode o workflow do app de novo, assim ele já vem preenchido.

#### 5. No iPhone
1. Abra `https://SEU-USUARIO.github.io/NOME-DO-REPOSITORIO/` no **Safari**.
2. Toque em **Compartilhar → Adicionar à Tela de Início** para ficar com ícone de app.
3. Abra, toque em **Ligar câmera** e permita a câmera.
4. Na engrenagem, abra **Servidor com Claude**, cole o endereço do servidor e a senha (`APP_TOKEN`). Toque em **Testar** e **Salvar**. Se houver um modelo do Teachable Machine configurado, ele tem prioridade: apague o link para usar o servidor.

### Dicas de uso
- Funciona melhor com o carro ocupando pelo menos 1/6 da largura da tela. Se aparecer **Aproxime**, chegue mais perto.
- Traseiras com o nome do modelo e da versão dão a identificação mais precisa.
- Se a confiança vier baixa, o app tenta de novo sozinho quando o carro aparece maior.
- O ano é uma estimativa pela geração do carro. Ajuste o ano na ficha do carro para ver o valor certo.
- Confira sempre o valor em https://veiculos.fipe.org.br antes de negociar.

### Custos e limites
- Cada carro novo na tela gera **uma** consulta ao Claude (modelo Claude Opus 5.5). O mesmo carro não é consultado de novo enquanto aparece.
- A API FIPE da Parallelum é gratuita, com limite diário de consultas. Se precisar de mais, crie um token gratuito seguindo a documentação da API (https://deividfortuna.github.io/fipe/v2/) e adicione no Cloudflare: *Workers & Pages → scanner-fipe → Settings → Variables and Secrets → Add*, nome `FIPE_TOKEN`, tipo *Secret*. O servidor guarda as respostas da FIPE em cache para economizar consultas.

## Se não aparecer nenhuma caixa
Na engrenagem, abra **Diagnóstico**. Ele mostra o tamanho da câmera, o detector, quantos quadros por segundo estão sendo analisados e o último erro. Toque em **Copiar diagnóstico** e mande para quem estiver ajudando.
- Carros muito longe ou muito pequenos na tela não são detectados: aproxime.
- Em iPhones antigos, ligue **Detector rápido**.

## Estrutura
```
index.html, app.js, tracker.js, style.css   app da câmera (GitHub Pages)
gemini.js                                   reconhecimento com o Gemini
fipe-client.js                              consulta FIPE direto do celular
local.js                                    reconhecimento com Teachable Machine
dados/carros.json                           lista de modelos e versão de referência
dados/fipe.json                             preços FIPE (gerado pela ação mensal)
scripts/atualizar-fipe.mjs                  script que gera dados/fipe.json
config.js                                   endereço padrão do servidor
worker/src/index.js                          servidor: identificação com o Claude
worker/src/fipe.js                           servidor: busca na Tabela FIPE
worker/test/                                 testes da busca FIPE (npm test)
.github/workflows/                           publicação automática
```
