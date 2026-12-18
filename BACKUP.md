# Backup único compartilhado e sincronização em `bkps/`

No Edge ou Chrome corporativo, abra o almoxarifado e acesse **Usuários e Auditoria → Backups** e clique em **Autorizar pasta de backup**. Selecione diretamente a pasta `bkps` ao lado do `index.html` para conceder acesso somente aos backups. Se ela ainda não existir, selecione a pasta compartilhada que contém o `index.html` para que o aplicativo crie `bkps`. Confirme a permissão de escrita quando o navegador pedir. A autorização vale por estação/navegador e pode precisar ser renovada.

O navegador precisa permitir a seleção de pastas e a pasta precisa permitir leitura, criação e exclusão conforme as permissões corporativas. Valide a seleção e a primeira sincronização em uma estação antes de disponibilizar o fluxo às demais. O acesso à pasta deve ser restrito à equipe autorizada; a partir do schema v4, os PINs são armazenados apenas como hash derivado (`PBKDF2-SHA256` com salt individual), nunca em texto claro.

## Arquivo único compartilhado (`bkps/almox_backup.json`)

Independentemente de quantas máquinas estejam abertas ou de quais operadores estejam logados em cada uma, todas as estações gravam e leem **o mesmo arquivo único**: `bkps/almox_backup.json` (sem subpastas por operador ou por máquina).

- **Sincronização sob demanda (sem polling em máquina parada)**: estações ociosas não fazem requisições contínuas ao servidor. A sincronização com `bkps/almox_backup.json` ocorre ao abrir/autorizar a pasta, ao navegar entre as abas do sistema, imediatamente antes de confirmar novas movimentações (retiradas, empréstimos, estoque, passagem de plantão e operadores) e logo após salvar qualquer alteração.
- **Mesclagem entre máquinas**: retiradas, empréstimos, movimentações/itens de estoque, passagens de plantão, cadastro de usuários e log de auditoria são mesclados por identificador e horário de atualização, preservando o operador ativo localmente em cada máquina.
- **Migração de backups antigos**: caso uma pasta `bkps` ainda contenha subpastas antigas (`op-*`) e ainda não possua `almox_backup.json`, o sistema consolida os arquivos válidos automaticamente na primeira sincronização.

Os botões de exportação (**Baixar JSON**) e importação manual (**Importar Backup (.json)**) continuam disponíveis. Ao restaurar um backup manual com PIN, o arquivo compartilhado `bkps/almox_backup.json` também é atualizado para que as demais máquinas adotem a base restaurada.

A pasta `bkps/` é ignorada pelo Git. Mantenha o compartilhamento corporativo restrito e publique apenas os arquivos da aplicação caso seja necessário hospedar uma cópia.
