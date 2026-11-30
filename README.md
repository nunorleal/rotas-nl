# Rotas NL

Biblioteca pessoal de trajetos e viagens em português de Portugal. Guarda os links originais do Google Maps, organiza percursos por etapa e consulta os dados próprios offline. A instalação começa sem trajetos ou viagens.

## Executar no computador

É necessário Node.js 22.13 ou superior e pnpm 11.25.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Abre o endereço apresentado no terminal. Podes criar trajetos e viagens no navegador sem configurar serviços externos. O Vite executa também as funções de `api/` em desenvolvimento.

```sh
pnpm test
pnpm build
pnpm preview
```

Usa a compilação de produção para testar o service worker. A PWA funciona em HTTPS ou localhost. Para testar num telefone através da rede local, usa um endereço servido por HTTPS com um certificado aceite pelo dispositivo.

## Configurar Supabase

1. Cria um projeto Supabase. Aplica a [migração inicial](supabase/migrations/202611280001_library.sql) no SQL Editor ou com `supabase db push` num projeto ligado.
2. Ativa o fornecedor Email. Em **Authentication → URL Configuration**, define o endereço de produção em **Site URL** e adiciona os endereços exatos de desenvolvimento e produção a **Redirect URLs**. Por exemplo, `http://localhost:5173/` no ambiente local. Inclui `{{ .ConfirmationURL }}` no modelo de email para enviar o link. Podes incluir também `{{ .Token }}` para permitir iniciar sessão com um código dentro da PWA instalada.
3. Copia `.env.example` para `.env.local` e preenche `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY`. Para os serviços Google do servidor, define também `SUPABASE_URL` e `SUPABASE_PUBLISHABLE_KEY` com os mesmos valores. Usa exclusivamente a chave publicável nestas quatro variáveis.
4. Inicia sessão em **Definições → Conta e sincronização**. Abre o link do email no navegador onde queres usar a aplicação, ou introduz o código na PWA. A biblioteca sem conta tem armazenamento próprio. Para adicionar os seus dados à conta, escolhe **Juntar dados locais**. Numa instalação privada, podes fechar o registo público após criar os utilizadores autorizados.

As alterações são primeiro guardadas no IndexedDB. A sincronização envia-as quando há rede e recebe alterações através do Supabase Realtime, com verificação periódica. A migração ativa RLS, usa UUID, regista revisões e mantém as relações com pontos e etapas na mesma transação da alteração. Se dois dispositivos alterarem o mesmo registo, **Definições** permite escolher a versão a guardar. O JSON permite cópias manuais. Confirma a política de cópias automáticas do teu projeto Supabase.

## Configurar Google Maps Platform

Ativa a faturação e as APIs que utilizares no projeto Google Cloud.

| Variável | Onde definir | API e restrições |
| --- | --- | --- |
| `VITE_GOOGLE_MAPS_BROWSER_KEY` | Navegador, em tempo de compilação | Maps JavaScript API. Restringir pelos endereços HTTP autorizados. |
| `GOOGLE_ROUTES_SERVER_KEY` | Ambiente privado do servidor | Routes API. Restringir à API e, quando houver saída com IP fixo, aos IP autorizados. |
| `GOOGLE_GEOCODING_SERVER_KEY` | Ambiente privado do servidor | Geocoding API. Opcional. Restringir à API e, quando aplicável, aos IP autorizados. |

Reinicia o servidor de desenvolvimento ou faz uma nova publicação após alterar as variáveis. Em **Definições → Google Maps Platform**, podes ativar a integração e verificar a configuração do servidor. Define também limites no Google Cloud. Cada conta tem um limite conjunto de 20 pedidos de cálculo e localização por hora. A aplicação pede os resultados apenas por ação explícita e reutiliza o resultado na vista aberta.

Links completos com pontos explícitos e links encurtados são interpretados sem extrair páginas do Google Maps. O servidor valida cada redirecionamento e só segue ligações para os encurtadores autorizados. Alguns URLs têm pontos em formatos opacos e podem exigir preenchimento manual. **Abrir no Google Maps** usa o link original quando existe. Para trajetos sem link, a aplicação usa a sintaxe universal com até três pontos intermédios e 2 048 caracteres. Guarda o link original para percursos mais extensos. [Documentação dos URLs do Google Maps](https://developers.google.com/maps/documentation/urls/get-started)

Cálculos, geocodificação e geometria obtidos através das APIs são apresentados temporariamente. Os totais guardados, as estatísticas, as exportações e o funcionamento offline usam dados próprios introduzidos ou importados pelo utilizador. Consulta os termos aplicáveis ao teu país de faturação. [Políticas de dados e atribuição da Routes API](https://developers.google.com/maps/documentation/routes/policies)

## Publicar no GitHub Pages

Em **Settings → Pages → Source**, seleciona **GitHub Actions**. O fluxo de publicação compila a aplicação e publica apenas `dist-pages/` a cada atualização da branch predefinida `redesign-premium`, em [nunorleal.github.io/rotas-nl](https://nunorleal.github.io/rotas-nl/). O site tem um endereço público.

Para ativar a sincronização, aplica a migração Supabase e define `SUPABASE_URL` e `SUPABASE_PUBLISHABLE_KEY` nas variáveis do repositório em **Settings → Secrets and variables → Actions → Variables**. Adiciona `https://nunorleal.github.io/rotas-nl/` aos endereços de redirecionamento da autenticação no Supabase e executa novamente o fluxo de publicação.

A instalação do Pages guarda os trajetos no navegador. Com o serviço de resolução configurado, cola o link curto para a aplicação o interpretar. Também podes usar **Abrir link curto** e colar o endereço da barra do navegador em **Endereço completo do Google Maps**. O Rotas NL mantém o link original e aproveita os pontos e coordenadas explícitas para mostrar um traçado esquemático. Os quilómetros e o tempo podem ser preenchidos a partir do resumo de uma rota. Para levar trajetos da versão local para o site, usa a exportação e o restauro de JSON em **Definições**.

Para ligar o Pages a um servidor de resolução, define a variável de repositório `MAPS_RESOLVER_URL` do GitHub Actions com o endereço HTTPS da função `/api/resolve-link`. No servidor, define `MAPS_RESOLVER_ORIGIN` com a origem do site Pages, por exemplo `https://nunorleal.github.io`. A função valida os redirecionamentos e recebe apenas o link introduzido.

## Cálculo com openrouteservice

Em **Definições → openrouteservice**, abre a conta HeiGIT e guarda no Rotas NL a chave Standard gratuita. A chave fica no navegador. Ao calcular, o Rotas NL envia as coordenadas à HeiGIT. Esta integração funciona no GitHub Pages.

Quando interpretas um link com coordenadas completas, a aplicação calcula os valores em falta. Também podes usar **Calcular com openrouteservice** ao editar um trajeto. A app mostra e guarda os quilómetros, a duração, os troços e o traçado calculado. Os valores já introduzidos são preservados. O cálculo usa o perfil de carro para mota e requer coordenadas em todos os pontos.

## Publicar no Vercel

1. Publica o repositório no GitHub e importa-o no Vercel, com a raiz deste projeto e a predefinição **Vite**.
2. Usa Node.js 22.x. Define as variáveis aplicáveis de `.env.example` e ativa o Corepack com `ENABLE_EXPERIMENTAL_COREPACK=1` para usar a versão indicada em `package.json`.
3. Publica. O Vercel serve `dist/` e as funções TypeScript de `api/`. Regista o endereço final nas listas de URLs do Supabase e nas restrições HTTP da chave Google do navegador. [Vite no Vercel](https://vercel.com/docs/frameworks/frontend/vite)

No Safari do iPhone ou iPad, usa **Partilhar → Adicionar ao ecrã principal**. No Safari do Mac usa **Ficheiro → Adicionar à Dock**. Em Android, procura **Instalar aplicação** no Chrome. Abre a biblioteca online uma vez para instalar o service worker e obter os dados da conta. Os dados próprios no dispositivo continuam consultáveis quando a ligação falha. A instalação no navegador e o ecrã principal podem ter armazenamento local separado, consoante a plataforma.

## Dados e formatos

- Importa GPX, KML e KMZ em **Definições**. Para My Maps, exporta primeiro o mapa em KML ou KMZ. São importados pontos e traçados estáticos.
- Nos detalhes de um trajeto, exporta GPX ou KML com coordenadas próprias. Na lista, exporta os resultados filtrados em CSV.
- O restauro de JSON junta os registos da cópia à biblioteca. Os identificadores existentes são substituídos após confirmação.
- Em **Definições**, podes incluir a chave do openrouteservice na exportação JSON para a restaurar noutro dispositivo. O ficheiro com a chave deve ficar num local privado. Ao restaurar, a aplicação pede confirmação antes de guardar a chave no navegador.
- Os cartões, os detalhes, os mapas das viagens e a pré-visualização do editor mostram o mapa de fundo por baixo do percurso quando há ligação. Os mapas interativos usam Google Maps quando está configurado e OpenStreetMap nas restantes instalações. Sem ligação, o traçado guardado continua visível.
- Nos gráficos, a data de cada trajeto é a de realização, a prevista ou, na falta destas, a de criação. Seleciona uma barra para ver o valor.
- As rotas podem ser arrastadas na lista de etapas em computador. Os botões **Subir** e **Descer** também permitem reordenar por toque e teclado.

## Estrutura

- `src/` contém a interface React, os modelos, as transferências de ficheiros e a persistência local e remota.
- `api/` expõe as funções Vercel e `server/` contém as rotinas que partilham.
- `supabase/migrations/` contém o modelo de dados, as políticas de acesso e a sincronização por revisão.
- `scripts/` gera o service worker com a lista de ficheiros de cada compilação.
- `tests/` valida links, redirecionamentos, ordenação de etapas, conflitos e formatos de exportação.
