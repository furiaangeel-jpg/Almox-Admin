# Almox-Admin — edição Python / SQLite

## Iniciar como um aplicativo do Windows

A versão de uso deve ser baixada como **AlmoxAdmin.exe** na seção Releases da branch Python. O executável inclui o runtime Python; não exige Python instalado, PATH ou configuração dos aliases da Microsoft Store.

1. Abra https://github.com/furiaangeel-jpg/Almox-Admin/releases.
2. Baixe o executável \`AlmoxAdmin.exe\` da publicação mais recente com etiqueta \`python-v...\`.
3. Salve-o em uma pasta sua, por exemplo \`Documentos\\Almox-Admin\`, e execute com duplo clique.
4. A janela inicial tem **Abrir sistema**, **Verificar atualizações**, **Abrir pasta dos dados** e **Exportar backup JSON**.
5. Mantenha o inicializador aberto durante o uso pelo navegador. Fechar o inicializador encerra o servidor local.

O workflow publica uma versão de prévia quando a branch \`python-migration-safe\` recebe alterações. O botão Atualizar consulta essas publicações, baixa o executável e substitui a instalação depois que o programa fecha. A atualização não modifica a pasta do banco.

## Dados e preservação

O banco SQLite fica em:

\`%LOCALAPPDATA%\\Almox-Admin\\data\\almoxarifado.sqlite3\`

Ele fica fora do executável e da pasta de download. Substituir \`AlmoxAdmin.exe\` não remove o banco. Não exclua manualmente essa pasta.

O documento de dados completo é preservado no SQLite, incluindo IDs, protocolos, hashes de PIN, usuários, retiradas, empréstimos, estoque, movimentações, passagem de plantão, auditoria, exclusões e campos adicionais.

O servidor mantém até 30 snapshots antes de substituições. A opção Exportar backup JSON baixa uma cópia do banco.

## Migrar o JSON que você já exportou

1. Guarde o arquivo JSON fora da pasta do programa.
2. Execute \`AlmoxAdmin.exe\` e clique em **Abrir sistema**.
3. Entre em **Usuários e Sistema → Backups → Importar Backup (.json)**.
4. Confira a prévia, os operadores e as quantidades antes de confirmar.
5. Feche e abra o executável novamente e confira se os mesmos dados continuam presentes.
6. Exporte também uma cópia pelo botão **Exportar backup JSON**.

O primeiro início cria uma base padrão. Os dados reais só entram quando você importa o JSON. Não use um backup de uma base recém-inicializada se ele não contém seus registros de trabalho.

## Versão antiga

A branch \`main\` permanece intacta. A migração está isolada em \`python-migration-safe\`; o armazenamento antigo do navegador, IndexedDB, arquivos JSON e pasta \`bkps\` não são apagados.

## Requisitos e limites

- Windows 10/11.
- O executável não precisa de instalação separada de Python nem de dependências.
- A interface e parte das regras continuam em HTML/CSS/JavaScript nesta primeira etapa; Python controla o servidor e a persistência SQLite.
- Esta build usa SQLite local em um computador. Não compartilhe o arquivo SQLite diretamente pela rede para várias estações; o uso multiestação exige um serviço Python central.

## Desenvolvimento e testes

Para executar pelo código-fonte, use Python 3.10+ e \`py -3 python_app/desktop.py\`.

Testes: \`py -3 -m unittest discover -s python_app/tests -v\`.
