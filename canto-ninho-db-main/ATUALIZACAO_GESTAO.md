# Atualização geral do Canto & Ninho

## Como conferir com dados fictícios

1. **Pareamento de Casais.** Selecione um macho e uma fêmea ativos da mesma espécie, informe o início, o término, o objetivo e salve. Abra o card em Consultar e verifique os identificadores e anilhas dos pais. A Agenda mostra início, avisos prévios, término e pendência após o vencimento. Em Renovar pareamento, indique um novo período posterior ao anterior e preencha o motivo. A ficha mostra os dois períodos. Encerrar registra data e motivo. Suspender e Retomar registram decisões na ficha.
2. **Cadastro de Anilhas.** Para cadastrar um lote manualmente, informe os metadados presentes no documento e cole um código por linha. Para experimentar a importação, crie um PDF de teste contendo linhas como “Espécie: Cyanoloxia brissonii”, “Lote: TESTE”, “Ano: 2026” e “Anilha: IBAMA ZZ 020002”. Clique em Anexar PDF de anilhas, selecione o PDF e clique em Ler PDF. Confira as sugestões, selecione somente os códigos confirmados e finalize. Baixe o original pela ficha da anilha. A tela aceita o preenchimento manual quando o documento não tem uma estrutura reconhecida.
3. **Reprodução.** No card do casal, registre postura, ovoscopia e início da incubação. Registre a eclosão de um ovo e abra a ficha do filhote. Selecione uma anilha disponível compatível e confirme a data em que ela foi usada. A anilha aparece como Utilizada e deixa de constar nas opções de outros filhotes. A Árvore genealógica mostra o filhote provisório abaixo dos pais. A promoção ao Plantel reutiliza a linhagem e a anilha. O código também pode ser registrado pela ficha rápida do filhote.
4. **Estoque.** Cadastre NÍGER em gramas com quantidade adquirida zero. Registre uma compra de 200 g por R$ 800 e outra de 0,3 kg por R$ 600. O saldo passa a 500 g, com custo médio ponderado de R$ 2,80/g. Registre um consumo de 100 g, com a finalidade Alimentação. A lista mostra um produto, com 400 g. Em Ver produto, confira as duas compras e a saída. Uma saída de 401 g é recusada. Para saldos históricos sem informação de custo suficiente, a tela indica A conferir. Use o ajuste documentado com data e justificativa para registrar a correção conferida.
5. **Calendário e relatórios.** A Agenda alterna entre dia, semana e mês. Em Relatórios, selecione reprodução, anilhas ou estoque, informe o período e exporte CSV ou PDF. O relatório reprodutivo aceita filtro por casal.

## SisPass e dependências

A referência federal consultada em 29/11/2026 é a IN Ibama nº 10/2011, atualizada pela IN nº 14/2017, especialmente os arts. 35 e 36. A tela de Conformidade SisPass oferece 10 meses, 8 dias e 15 dias como parâmetros iniciais de conferência. O criador revisa a aplicabilidade no órgão responsável, registra fonte, jurisdição e data, e ativa os alertas. A aplicação armazena a conferência e o comprovante informados, sem consultar ou enviar dados ao SisPass. A renovação é um registro de manejo interno e não concede autorização de transporte ou permanência.

A leitura de PDFs textuais usa o leitor incluído no aplicativo. Para documentos digitalizados, a opção de OCR precisa baixar os recursos do Tesseract e o modelo em português. Todas as sugestões passam por revisão manual. O limite atual é de 300 KB por PDF anexado. A sincronização e a restauração na nuvem também continuam sujeitas aos limites de tamanho do pacote de dados da versão atual. O backup local inclui os PDFs anexados.

As notificações com o aplicativo fechado usam a infraestrutura Web Push existente e dependem do Worker atualizado, permissões e sincronização. Os alertas do calendário local podem ser consultados após reabrir o aplicativo.

## Base e validação

A atualização combina a versão de integridade da reprodução com os crachás e os ajustes de uso diário da versão subsequente. Mantém a chave de armazenamento e a versão de backup. As coleções acrescentadas são opcionais na leitura de backups antigos.

Na raiz, execute `node --test tests/audit-regressions.test.cjs`. Com Playwright, Chromium e as dependências do Worker disponíveis, execute `node --test tests/pilot.test.cjs`. O piloto usa Chromium, SQLite e dados fictícios, com entrega Web Push simulada. As verificações de navegação e crachás podem ser repetidas com os roteiros em `verificacao_uso_diario/`. O ensaio de importação automatizado usa um PDF textual fictício. A qualidade do OCR em documentos digitalizados reais, a entrega de notificações em aparelhos físicos e a implantação em produção ficam para homologação.
