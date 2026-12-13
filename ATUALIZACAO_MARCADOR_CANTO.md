# Atualização do Marcador de Canto — Canto & Ninho

## O que foi implementado

- Mantido o marcador de tempo de observação e os registros de cantos já existentes.
- Adicionada gravação pelo microfone com MediaRecorder, quando o navegador oferece suporte.
- Adicionada importação de arquivos de áudio.
- Adicionada biblioteca de referências por espécie, com um padrão principal e referências complementares.
- Adicionada comparação acústica exploratória entre uma gravação e uma referência.
- Adicionada avaliação assistida de completude (completo, parcial ou inconclusivo), com observações.
- Adicionados histórico de gravações e avaliações, reprodução e download individual dos áudios.
- Metadados das referências são uma coleção sincronizável `songReferences`; a coleção é opcional para compatibilidade com backups antigos.

## Armazenamento e limitações

Os arquivos binários de áudio são armazenados no IndexedDB do navegador/dispositivo. Eles **não são enviados para a nuvem nem incluídos no backup JSON** nesta versão. Os registros e metadados (incluindo vínculos e avaliações) são mantidos nos dados do aplicativo; para preservar os arquivos, use o botão **Baixar** de cada gravação/referência e mantenha uma cópia externa.

A análise automática atual é deliberadamente exploratória: calcula características acústicas médias (nível RMS, cruzamentos por zero e centróide espectral) e produz um indicador de semelhança entre dois arquivos. Esse indicador não identifica fonemas/notas específicas, não verifica a sequência completa e não determina cientificamente se o canto de *Sporophila bouvreuil* está completo. A classificação de completude é assistida pelo criador. Não exibir o indicador como nota de qualidade da ave.

A classificação automática validada por elementos obrigatórios exige uma biblioteca de gravações rotuladas e um modelo específico validado para o perfil de canto. Essa etapa não está incluída.

## Publicação

O diretório de saída Cloudflare Pages permanece `public/`. Foi atualizado o cache do Service Worker para `canto-ninho-v62-marcador-audio`, para que clientes recebam a nova versão. O arquivo `functions/lib/sync-core.js` foi atualizado junto com `public/sync-core.js` para reconhecer a nova coleção `songReferences`.

Antes de publicar, faça backup JSON do aplicativo. Após a implantação, abra o aplicativo e confirme a atualização. O teste de gravação real depende de navegador compatível, permissão de microfone e contexto seguro (HTTPS ou localhost).
