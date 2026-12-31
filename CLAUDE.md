# Notas para o Claude

Complemento do `README.md`, com o que já custou caro aprender.

## Publicar EAS Update (OTA)

```bash
npx eas-cli update --channel production --environment production --message "..."
```

O `--environment production` é **obrigatório**. Sem ele a CLI não carrega variável
nenhuma — nem do EAS, nem do `.env` local — e o app sai publicado sem
`supabaseUrl` no manifesto, ou seja, sem falar com o servidor.

Toda variável `EXPO_PUBLIC_*` precisa existir em **dois** lugares:

| Onde | Quem usa |
|---|---|
| `eas.json`, em `build.*.env` | EAS Build (builds nativos) |
| Ambiente `production` do EAS | `eas update` (OTA) |
| `.env` local | `npm start` no seu Mac |

Cadastrar uma nova: `npx eas-cli env:set --name X --value Y --environment production --visibility plaintext --scope project`.
As chaves de cliente (URL do Supabase, chave publishable, IDs do OAuth) são
públicas por natureza e já estão versionadas. A `SUPABASE_SERVICE_ROLE_KEY`
nunca vai para o EAS nem para o app.

### Ao subir a versão do app, publique um update novo

O `runtimeVersion` segue a `version` do `app.config.ts`. Subir de 1.1.1 para
1.1.2 **órfã todos os updates já publicados**: eles continuam servidos para
quem está na 1.1.1, e quem atualizou pela loja passa a receber
`noUpdateAvailableOnServer` — corretamente, porque não existe update para o
runtime novo. Isso parece OTA quebrado e não é. Depois que a versão nova chega
na loja, publique um update para ela.

### Update aplicado no splash

A partir do binário 1.1.3, quando a abertura roda o código embutido no binário (instalação
nova, ou logo depois de atualizar pela loja), o app procura o update durante o
splash e recarrega antes da primeira tela (`src/lib/startupUpdate.ts`, tetos de
3s para checar e 8s para baixar). Antes disso a primeira sessão de quem
instalava sempre rodava o código da loja.

No binário 1.1.3 o reload derruba parte dos aparelhos (Sentry GLYPE-G), por um
bug do `expo-modules-core` do SDK 54 corrigido no 55.0.18 (expo/expo#43937,
nunca levado ao 54). **Não é só iOS 15**: até 29/11/2026, dos 8 crashes, 5 foram
no iOS 15 e 3 no 18, 26 e 27.

O bloqueio por OTA no iOS 15 (22/11) não dá para considerar efetivo: houve
crash no iOS 15 em 24/11, e nenhum `skipped_old_ios` em 14 dias. A explicação
provável é que, na abertura do código embutido, quem decide recarregar é o
código da loja, e não o do OTA. Regra prática: OTA não conserta o que roda
**antes** do OTA ser aplicado; isso só se corrige com binário novo.

A 1.1.4 sobe para o SDK 55 e aplica o update no splash em todo iOS, e isso
**resolveu o GLYPE-G**. A última ocorrência foi em 26/11/2026, ainda na 1.1.3.
Entre 20/11 e 19/12 foram 409 `applied`, quase todos na 1.1.4, e nenhum crash.
Com a taxa de cerca de 4% dos reloads que se via na 1.1.3, seriam uns 15. Se o
GLYPE-G voltar, desconfie primeiro de uma subida do `expo-modules-core` ou do
`expo-updates`.

### SDK do Expo

O SDK 55 é o último que aceita iOS 15 (mínimo 15.1). Do 56 em diante o mínimo
é iOS 16.4: quem tem iPhone 7 ou 6s para de receber versões novas da loja e
fica preso no último binário compatível, sem OTA novo. Antes de subir para o
56+, conferir no PostHog quantas pessoas ainda abrem o app no iOS 15.

O `eas.json` fixa `ios.image` em `sdk-55` (Xcode 26.2) nos três perfis. Não
troque por `latest`: app compilado com o Xcode 27 fecha ao abrir no iOS 27 se
não usar o ciclo de vida por cenas (`UIScene`), e o SDK 55 não usa. Visto num
iPhone em 30/12/2026, num build local. Ao subir o SDK, troque o apelido junto;
do 57 em diante existe `ios.enableSceneSupport`.

### Conferir o que foi publicado

O manifesto servido aos aparelhos mostra o `extra` real. Vale conferir sempre,
porque um update sem configuração quebra o app sem gerar erro no publish:

```bash
curl -s -H "expo-platform: ios" -H "expo-runtime-version: 1.1.2" \
  -H "expo-channel-name: production" -H "expo-protocol-version: 1" \
  -H "accept: multipart/mixed" \
  "https://u.expo.dev/76ed59a4-4e45-4b2a-b1ab-eb531696ff95" \
  | grep -c supabaseAnonKey
```

### Desfazer

```bash
npx eas-cli update:roll-back-to-embedded --channel production --runtime-version 1.1.2 --message "..."
```

O `--runtime-version` é obrigatório em modo não interativo. O rollback devolve
os aparelhos ao bundle que veio dentro do app, e qualquer update publicado
depois o substitui.

### Source maps

O `eas update` **não** envia source maps. Depois de publicar:

```bash
npx eas-cli env:exec production "npx sentry-expo-upload-sourcemaps dist"
```

Precisa rodar com o `dist/` do publish, senão os debug IDs não casam.

## Analytics (PostHog EU)

**Telas não precisam ser instrumentadas.** O `ScreenTracker`, no layout raiz,
reporta cada rota como `$screen` — o evento padrão do PostHog, que alimenta os
relatórios de sessão, bounce e funil por tela. O nome é o padrão da rota
(`game/[rawgId]`), então ID não vira tela nova. Em dev cada tela aparece no
console como `[analytics] $screen <nome>`.

Eventos de ação usam `track()`, em `snake_case`, com o id do Supabase quando
precisar identificar alguém — nunca email nem nome.

| Área | Eventos |
|---|---|
| Sessão | `$screen` (automático); instalação, abertura e background vêm do `captureAppLifecycleEvents` |
| Updates | `updates_status`, `updates_check` / `updates_check_failed` (a cada abertura); `updates_startup` (`result`: `applied`, `none`, `check_timeout`, `fetch_timeout`, `not_new`, `error`; `ms`; `skipped_old_ios` só no binário 1.1.3), só quando a abertura roda o código embutido da loja |
| Cadastro e login | `signup_succeeded` / `signup_failed`, `signin_succeeded` / `signin_failed` / `signin_canceled`, `signout`, `account_deleted` — todos com `method` (`email`, `apple`, `google`). `signin_failed` e `signup_failed` levam `reason` (código do Supabase, `http_NNN`, `network` ou `unknown`; no login com Apple e Google só desde o PR #34; `network` é a pessoa sem internet e não vira alerta no Sentry; nunca a mensagem, que pode trazer o email; `username_taken` é nosso). No cadastro por email: `signup_opened` (`source`: `login`, `login_error`, o botão que aparece quando o login é recusado), `signup_blocked` (`reason`: `username_short`, `email_invalid`, `password_short`; não chegou ao servidor), `signup_abandoned` (`had_username`, `had_email`, `had_password`, `attempted`; saiu da tela sem criar a conta, mas não conta quem fecha o app) |
| Redefinir senha | `password_reset_requested`, `password_reset_succeeded` (dispara também `signin_succeeded`), `password_reset_failed` (`step`: `request`, `confirm`; `reason`) |
| Onboarding | `onboarding_started` (até 07/12/2026 saía duas vezes por pessoa; conte pessoas, não eventos), `onboarding_step_completed` (`step`, `name`, `skipped`, `count`; no `follow`, também `shown` (sugestões na tela), `loaded` (a lista já tinha chegado) e `ms` (tempo no passo); eventos antigos não têm esses três), `onboarding_finished` (`last_step`) |
| Review | `review_game_picked`, `review_editor_opened` (`mode`), `review_editor_abandoned` (`mode`, `had_body`, `had_score`), `review_created` (`flow`: `editor`; `quick`, a nota dada direto na página do jogo; `home`, a nota depois do "Terminei" no Jogando agora; sem `flow` = editor, antes dessa mudança), `review_updated`, `review_deleted` |
| Deck | `discover_opened` (`source`), `discover_swipe_left` / `right`, `discover_view_details`, `discover_queue_exhausted` |
| Biblioteca e social | `game_added_to_library`, `game_removed_from_library`, `user_followed` / `user_unfollowed`, `review_liked` / `review_unliked` (`review_id`, `source`: `feed`, `community` (feed da comunidade da Home), `review`, `profile`; desde 08/12/2026), `comment_created` / `comment_deleted`, `content_reported`, `user_blocked` / `user_unblocked` |
| Avaliação na loja | `review_prompt_requested` (`trigger`: `review_created`, `discover_session`, `recap_viewed`, `stats_viewed`; `ask_number`, `happy_moments`), `review_prompt_failed` (`trigger`, `reason`: `unavailable`, `error`), `store_review_opened` (`source`: `profile`) |
| Home | `now_playing_action` (`action`: `finished`, `dropped`, `opened`; `game_id`), `home_game_opened` (`section`: `ps_plus`, `community_week`; `rawg_id`) |
| Push | `push_prompt_shown` (`trigger`: `onboarding`, `review_created`), `push_prompt_answered` (`answer`: `enable`, `later`; `trigger`), `push_permission_result` (`status`: `granted`, `denied`; `trigger`: os dois e `profile`), `push_opened` (`types`), `push_setting_changed` (`enabled`) |
| Outros | `collection_opened`, `language_changed`, `featured_game_opened` (`rawg_id`; card de destaque da Home, em `src/config/featured.ts`) |

Dois funis montam sozinhos a partir disso:

- **Cadastro:** `$screen login` → `signin_succeeded` → `onboarding_finished` → `review_created`
- **Review:** `$screen review/pick-game` → `review_game_picked` → `review_editor_opened` → `review_created`, com `review_editor_abandoned` mostrando quem desistiu no editor

O primeiro login com Apple ou Google dispara **os dois**, `signin_succeeded` e
`signup_succeeded` — a conta recém-criada é reconhecida pelo `created_at` de
menos de um minuto. Sem isso, cadastro por login social não contava como
cadastro em lugar nenhum.

Até o OTA de 07/12/2026 (PR #21), o login desmontava e remontava a navegação
inteira enquanto buscava o perfil (`AuthGate`, em `app/_layout.tsx`). Isso
montava o onboarding duas vezes e dobrava o `onboarding_started`. Nos dados
anteriores, conte pessoas, não eventos. Telas que disparam evento ao montar
dependem de a navegação não ser remontada: não volte a trocar o `Stack` pelo
carregando depois da primeira abertura.

Evento novo entra nesta tabela. É o que evita dois nomes para a mesma coisa.

## Performance (Sentry)

Até dezembro de 2026 o painel ficou vazio: `tracesSampleRate` sozinho não mede
nada, falta a `reactNavigationIntegration` (`src/lib/sentry.ts`). Cada tela vira
uma transação com o nome da rota, com as chamadas de rede dentro.

- 10% das telas são medidas (`tracesSampleRate`), sorteadas uma a uma.
- A primeira transação é a abertura. O span `app.boot` vai do início do JS até a
  primeira tela de verdade, incluindo a espera do update no splash.
- `startScreenTracing` é chamado no `ScreenTracker`, em `app/_layout.tsx`.
- Os parâmetros das URLs são removidos antes do envio (`beforeSendTransaction`):
  as consultas ao Supabase levam id de pessoa. Não tire isso.
- Em dev o Sentry não envia nada.

## PS Plus do mês na Home

A linha "PS Plus do mês" lê `src/config/psPlus.ts`. A Sony anuncia os jogos
do Essential na última quarta-feira do mês; para o mês seguinte, acrescente um
item com `from`, `until` e os `rawgIds` (procure na busca do app e confira que
não é coletânea nem edição antiga) e publique um OTA. Mês sem cadastro: a linha
some sozinha. Dá para cadastrar com antecedência.

## Notificações push

Um resumo por dia, às 19h no fuso do aparelho, com seguidores, curtidas e
comentários novos. O servidor (migration 0016, função `push-digest`, `pg_cron`)
está em produção desde 12/12/2026, **desligado**: o cron não chama nada sem
`push_digest_secret` no Vault, e a função responde 503 sem
`PUSH_DIGEST_SECRET`. Os comandos de ligar e desligar estão no fim da
migration.

- O app (`src/lib/push.ts`) carrega o `expo-notifications` só se o binário tem
  o módulo nativo: ele exige os módulos já ao ser importado, e importá-lo
  direto quebraria a 1.1.4 num OTA. Nunca faça `import` dele fora dali (só
  `import type`).
- O pedido de permissão (`src/lib/pushPrompt.ts`) só aparece no fim do
  onboarding, se a pessoa seguiu alguém, ou depois de uma review publicada.
  Tela própria antes da janela do sistema, no máximo 2 vezes por aparelho, 14
  dias entre elas. Quando ela aparece, o pedido de avaliação na loja não.
- `PUSH_ENABLED` (`src/config/push.ts`) desliga tudo no app por OTA.
- Android precisa do `google-services.json` (Firebase/FCM). Não fica no
  repositório: no EAS vem da variável de arquivo `GOOGLE_SERVICES_JSON`
  (secret, nos três ambientes). O projeto do Firebase é o `glype-6906f`, usado
  só para o FCM. A chave da conta de serviço (FCM V1) está nas credenciais
  Android do EAS; a cópia local fica em `~/.config/glype/`, nunca no repo.
- O módulo nativo entra no binário 1.1.5, junto com o `expo-store-review`.
  Na 1.1.4 e antes, tudo de push é no-op.
- O build local de iOS falha no Xcode novo com alvos de pod abaixo do iOS 15:
  suba o `IPHONEOS_DEPLOYMENT_TARGET` dos pods no `post_install` do
  `ios/Podfile` (gerado, não versionado). O EAS não tem esse problema.

## Pedido de avaliação na loja

`src/lib/reviewPrompt.ts` chama a janela **nativa** de avaliação
(`expo-store-review`). Pop-up próprio antes dela ("está gostando?") não: a
Apple recusa (diretriz 5.6.1) e o Google proíbe perguntar qualquer coisa antes
da janela dele.

- Só pede depois de um momento bom: review publicada (não edição), saída do
  Descobrir com 3+ jogos salvos, ou 5s+ no recap do mês ou nas estatísticas
  com conteúdo.
- E só se, neste aparelho: primeira abertura há 3+ dias, 3+ dias distintos de
  uso, 3+ momentos bons, e 120+ dias desde o último pedido. Um por abertura.
  Regras em `src/config/reviewPrompt.ts`; `REVIEW_PROMPT_ENABLED` desliga por OTA.
- O sistema decide se mostra: o iOS mostra no máximo 3 vezes em 365 dias, e
  nenhum dos dois conta se a pessoa viu ou avaliou. `review_prompt_requested`
  é pedido, não exibição. No TestFlight o iOS não mostra; em build de
  desenvolvimento mostra sempre, sem enviar nada.
- O módulo nativo entrou depois do binário 1.1.4. Nos binários sem ele o
  pedido automático é no-op (`requireOptionalNativeModule`); a linha "Avaliar o
  Glype" do perfil abre a página da loja e funciona em qualquer binário.

## Login por email

- O projeto está com confirmação de email **desligada** (`mailer_autoconfirm`).
  Ligar exige adaptar o cadastro no app antes: hoje ele espera a sessão na hora.
- Os emails saem por **SMTP2GO** (`mail.smtp2go.com:465`), de
  `nao-responda@glype.app`, desde 29/11/2026. Plano grátis: 1.000 por mês, 200
  por dia e 25 por hora no começo. A senha do SMTP fica no painel do
  Supabase e nunca vai para o repositório.
- O domínio `glype.app` está na Porkbun, com o DNS lá. Os CNAMEs `em1290852`,
  `s1290852._domainkey` e `link`, e o TXT `_dmarc`, são do envio de email:
  apagar qualquer um dos dois primeiros derruba a entrega.
- "Esqueci minha senha" (`app/(auth)/forgot-password.tsx`) usa código digitado
  (8 dígitos, vale 1 hora), não link, e depende do template "Reset password"
  conter `{{ .Token }}`. `PASSWORD_RESET_ENABLED` (`src/config/passwordReset.ts`)
  desliga tudo por OTA.
- `invalid_credentials` no login é quase sempre gente **sem conta**: em 30 dias
  (até 27/12/2026), só 1 de 48 pessoas que falharam já tinha entrado antes
  naquele aparelho. Por isso o erro oferece "Criar conta com este email".
- No cadastro, o nome de usuário é ajustado (`cleanUsername`) em vez de
  recusado, e a tela mostra como vai ficar. Nome repetido chega do Supabase como
  `unexpected_failure`; o `signUp` confere em `profiles` e troca por
  `username_taken`.
- O email digitado perde **todos** os espaços antes de ir ao servidor
  (`normalizeEmail`, no `auth.service.ts`). Com espaço no meio o Supabase
  recusa com `validation_failed`, e isso travou uma redefinição em 02/12/2026.
- `otp_expired` em `password_reset_failed` é código errado **ou** vencido: o
  Supabase não distingue. Trocar pela mesma senha conta como sucesso de
  propósito.
- A troca roda num client separado (`createRecoveryClient`): validar o código
  já cria sessão, e no client principal o AuthGate tiraria a pessoa da tela
  antes de a senha ser gravada.

## Edge Functions

Deploy **sempre** com `--no-verify-jwt`:

```bash
npx supabase functions deploy <nome> --no-verify-jwt --project-ref faryowbibtszfnwawecs
```

O app fala com as funções usando a chave `sb_publishable_…`, que não é um JWT.
Sem a flag o gateway passa a exigir JWT e recusa o app. Quem precisa de usuário
(`games-discover`, `delete-account`) valida o token dentro da função.

### Quando a RAWG cai

Em novembro de 2026 a RAWG ficou mais de uma semana sem responder. As funções de
catálogo agora seguem esta ordem: cópia do cache dentro do TTL → cópia vencida
(o `cache_meta` nunca é limpo) → tabela `games` como catálogo de reserva
(`_shared/fallback.ts`). Depois de uma falha de serviço (timeout, rede, 5xx, 429),
a RAWG é pulada por 10 minutos (`upstream:rawg:down` no `cache_meta`), para não
esperar 10s a cada chamada. Lista vazia nunca é gravada no cache. Respostas da
reserva levam `fallback: true`.

Entre a cópia vencida e a tabela `games` entra a IGDB (`_shared/catalog.ts`),
que tem o catálogo inteiro. Precisa de `TWITCH_CLIENT_ID` e
`TWITCH_CLIENT_SECRET` nas secrets do Supabase (app em dev.twitch.tv/console;
cópia local em `~/.config/glype/twitch`, para testar as consultas).

- O app identifica jogo pelo `rawg_id`. Jogo que só existe na IGDB ganha
  **`rawg_id` negativo**: IGDB 1942 → `-1942`. `games-detail` e `ensure-game`
  reconhecem o sinal e vão direto à IGDB.
- Antes de virar chave negativa, cada jogo da IGDB é procurado na tabela
  (igdb_id, slug, título + ano). Achou: volta com o `rawg_id` de verdade e o
  `igdb_id` é gravado na linha. É o que mantém reviews antigas ligadas.
- A nota da IGDB vai para `rawg_rating` na escala 0–5 da RAWG; o app mostra
  "IGDB" quando o `rawg_id` é negativo.
- Cache próprio (`igdb:*` no `cache_meta`). A IGDB limita a 4 req/s.
- Respostas da IGDB levam `source: 'igdb'`.

## Banco de dados

- `npx supabase db push --linked` roda o usuário. O classificador bloqueia esse
  comando para o Claude.
- Admins que recebem alerta de denúncia ficam em `app_admins` (migration 0012).
  A tabela não tem policy: só service_role e funções SECURITY DEFINER a leem.
  Inserir admin é escrita em produção — pedir autorização antes.
- Mudanças de status na biblioteca ficam em `user_game_events` (migration
  0015), gravadas por trigger em `user_games`; o app só lê. Toda escrita em
  `user_games` deve mandar `source` (`library`, `game`, `discover`, `review`).
  Eventos com `source = 'backfill'` são as linhas que já existiam: a data é a
  de entrada na biblioteca, não a da mudança.
- Coluna nova que o app envia só pode sair por OTA **depois** do `db push`:
  o PostgREST recusa a escrita com coluna desconhecida.

## Ambiente

- `zsh` não faz word splitting de `$VAR`: use `${=VAR}`, `xargs` ou argumentos
  explícitos, e cite padrões de glob (`--include='*.ts'`).
- `timeout` não existe no macOS.
- `expo lint` acusa erros em `supabase/functions` (imports remotos do Deno que o
  ESLint não resolve). É ruído conhecido, não regressão.
