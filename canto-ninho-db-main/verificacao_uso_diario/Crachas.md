# Crachás para gaiolas

Em **Plantel → Crachás**, selecione uma ave e um modelo. A prévia usa os dados do cadastro. Os botões permitem salvar a preferência e baixar um PDF individual. A opção **Baixar crachá para gaiola**, na ficha da ave, abre o mesmo seletor com essa ave escolhida.

| Modelo | Dimensões no PDF |
|---|---|
| Clássico | 100 × 70 mm |
| Com foto | 100 × 70 mm |
| Compacto | 70 × 40 mm |
| Com QR Code | 100 × 60 mm |

A opção QR exige uma gaiola ativa vinculada. A leitura abre a ficha da gaiola no endereço do aplicativo em que o crachá foi gerado. A ficha precisa estar disponível na conta usada para abrir o link.

## Verificação

Em Chromium, com dados fictícios, foram verificadas prévias, medidas dos PDFs, anilha, preferência após reabrir o aplicativo, acesso pela ficha e bloqueio de QR para ave sem gaiola. O código foi decodificado na prévia e em uma imagem do próprio PDF exportado. A navegação pelo endereço decodificado abriu a ficha de teste. Foram usadas telas de 1440 × 900, 390 × 844 e 320 × 740, com toque emulado nas duas telas menores. A suíte de regressão local passou em seis testes.

Para repetir o teste, sirva `public` com `python3 -m http.server 8774 --bind 127.0.0.1 --directory public` e execute `node verificacao_uso_diario/crachas.cjs` com Playwright, Chromium e as ferramentas `pdfinfo`, `pdftotext` e `pdftoppm` disponíveis. Use `CHROMIUM_PATH` para indicar um binário externo e `CANTO_URL` para indicar outra porta local.
