# Testes do Canto & Ninho

## Comando único (testes locais, sem rede e sem instalar nada)

Na raiz do projeto, com Node.js 24 ou mais novo:

```
npm test
```

Isso roda, nesta ordem declarada no `package.json` da raiz:

- `tests/audit-regressions.test.cjs` — regressões da auditoria (gaiola, agenda/backup, conflito por ficha, venda/devolução, agendador de lembretes);
- `tests/public-signup.test.cjs` — cadastro público, vínculo e recuperação por e-mail;
- `tests/telegram-reminders.test.cjs` — vínculo do Telegram e lembretes;
- `tests/smoke.test.cjs` — fumaça: sintaxe de todo o JavaScript (`node --check`), scripts embutidos nas páginas, JSONs válidos e paridade básica (API do `sync-core` cliente × servidor, versão × cache do service worker, ícones do manifesto e arquivos do cache offline existentes).

Sem npm, o equivalente direto é:

```
node --test tests/audit-regressions.test.cjs tests/public-signup.test.cjs tests/telegram-reminders.test.cjs tests/smoke.test.cjs
```

A lista é explícita de propósito: `tests/pilot.test.cjs` (navegador real) fica fora do comando padrão até as dependências dele serem instaladas (ver abaixo). **Ao criar um teste novo, acrescente o arquivo à lista do script `test` no `package.json` da raiz** — senão ele não roda no comando único.

Nenhum teste local usa rede, conta real, senha real ou dados de produção: o banco é SQLite em memória (`node:sqlite`) e as chamadas externas são simuladas.

## `package.json` da raiz — por que existe e o que ele não faz

- Existe só para dar o comando único (`npm test` / `npm run test:e2e`). É `private`, **sem dependências** e **sem script de build**.
- **Cloudflare Pages:** a publicação continua sem etapa de build, com `public/` como diretório de saída e `functions/` como Pages Functions. Como não há dependências nem build, o arquivo não muda o que é publicado: mesmo que o Pages rode `npm install` ao ver um `package.json`, não há nada para instalar e nada dele entra em `public/`. Se um dia o comando de build do Pages for alterado para algo como `npm run build`, será preciso criar esse script antes — hoje ele não existe de propósito.
- **Sem `"type": "module"` de propósito:** os testes são `.cjs`, os scripts de `public/` são clássicos e os de `functions/` já são detectados como ESM pelo Node e pelo bundler do Pages. Mudar o tipo do pacote seria uma alteração maior que o necessário. O aviso `MODULE_TYPELESS_PACKAGE_JSON` ao rodar os testes é inofensivo.
- **Não declare dependências pesadas aqui** (ex.: Playwright): se o Pages instalar dependências da raiz a cada publicação, isso pesaria o deploy sem nenhum ganho para o site. Dependência só de teste de navegador deve morar fora da raiz ou ser instalada sob demanda (ver pilot abaixo).

## Pilot de navegador (`tests/pilot.test.cjs`) — ainda não roda em máquina limpa (A-28)

Estado em 2026-12-26, conferido localmente: `npm run test:e2e` falha de imediato com `Cannot find module 'playwright'` (código de saída 1), antes de qualquer asserção. O que falta:

1. **`playwright`** — não declarado em nenhum `package.json` do projeto; também é preciso baixar o Chromium dele (`npx playwright install chromium`), pacote pesado.
2. **`web-push`** — o pilot importa `../push-worker/node_modules/web-push`. A dependência está declarada e fixada em `push-worker/package.json` (`web-push` 3.6.7, com `package-lock.json`), mas `push-worker/node_modules/` não vem no repositório; falta instalar.

Caminho futuro, quando for decidido destravar o pilot (não executado na v105 de testes, para não instalar pacotes grandes):

```
cd push-worker && npm ci && cd ..
npm install --no-save playwright@<versão fixada e testada>
npx playwright install chromium
npm run test:e2e
```

Ao fazer isso, fixe a versão exata do Playwright que passar, registre aqui e avalie onde a dependência deve morar para não pesar a publicação no Cloudflare Pages (ver aviso acima). O pilot usa só dados e senhas de teste locais, com servidor e banco em memória — nunca aponte ele para produção.

## Andaime do `audit-regressions` (A-27)

O script da página usa `location` e `history` como globais, como no navegador. O andaime de `loadApp()` agora fornece esses globais — os mesmos objetos expostos em `window.location`/`window.history`, com `href`, `origin`, `pathname`, `search`, `hash`, `reload()` e `replaceState`/`pushState` guardando o estado — e completa o `localStorage` com `removeItem`/`clear`. Nenhuma asserção foi alterada ou enfraquecida: antes eram 1/5 passando e 4 falhando com `location is not defined`; depois, 5/5.
