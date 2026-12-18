# Almox-Admin — edição Python / SQLite

## Iniciar sem executável empacotado

Esta alternativa evita o arquivo `AlmoxAdmin.exe`, que pode ser removido por antivírus por ser um executável Python recém-gerado.

1. Baixe o ZIP completo da branch `python-migration-safe`:
   https://github.com/furiaangeel-jpg/Almox-Admin/archive/refs/heads/python-migration-safe.zip
2. Extraia tudo para uma pasta local, por exemplo `Documentos\\Almox-Admin`.
3. Dê dois cliques em `Iniciar_Almox_Admin.bat`, na raiz da pasta.
4. O inicializador procura Python 3.10+; se não encontrar, tenta instalar Python 3.12 por usuário usando o WinGet oficial.
5. Quando abrir a janela Almox-Admin, use **Abrir sistema**.

Não é necessário baixar nem executar `AlmoxAdmin.exe`. O código Python permanece em texto e é executado pelo interpretador oficial instalado no Windows.

Se o WinGet não estiver disponível, o inicializador informa o endereço oficial python.org. Na instalação manual, marque **Add python.exe to PATH**.

O botão de atualização automática do inicializador é exclusivo da build empacotada. Nesta modalidade sem EXE, acompanhe as atualizações pelo repositório e baixe o ZIP mais recente; substitua os arquivos do programa sem apagar a pasta de dados.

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
