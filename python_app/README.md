# Almox-Admin — edição Python / SQLite

Esta branch contém a primeira etapa da migração segura para Python.

## O que muda

- Python inicia o sistema e serve a interface em http://127.0.0.1:8765/.
- SQLite passa a guardar uma cópia principal do documento de dados completo, com gravação transacional.
- A interface HTML/CSS/JavaScript atual é preservada nesta etapa para manter as telas e os fluxos enquanto a lógica de negócio é migrada gradualmente.
- O documento inteiro é armazenado como JSON dentro do SQLite. Campos extras, IDs, protocolos, hashes de PIN, usuários e históricos não são descartados.
- O servidor cria snapshots antes de substituir a base e mantém até 30 pontos de recuperação.
- Exportação da base Python: http://127.0.0.1:8765/api/export.

## Requisitos

Windows 10/11 e Python 3.10 ou superior. Não exige pip, Flask, Node.js ou privilégios de administrador.

## Migração dos dados existentes

**Não apague a pasta nem os dados da versão atual.**

1. Abra a versão atual do Almox-Admin no mesmo navegador e na mesma origem onde estão os dados verdadeiros.
2. Acesse Usuários e Sistema → Backups e use Exportar JSON. Salve fora da pasta do projeto, por exemplo em Documentos\Backup_Almox_Original.
3. Confira no aplicativo antigo os nomes dos operadores e as quantidades de retiradas, empréstimos, estoque e auditoria.
4. Baixe a branch python-migration-safe do repositório, mantendo a versão antiga intacta.
5. Execute python_app\Iniciar_Almox_Python.bat.
6. Na edição Python, entre na aplicação, acesse Usuários e Sistema → Backups e use Importar (.json) para carregar o arquivo do passo 2. A restauração guiada existente valida formato e SHA-256 antes de confirmar.
7. Após a restauração, o adaptador grava o documento completo no SQLite. Feche o navegador, reabra o .bat e confira os mesmos operadores e contagens.
8. Exporte também uma cópia em http://127.0.0.1:8765/api/export.

A primeira inicialização cria somente uma base padrão no SQLite. A importação do JSON antigo transfere os dados reais. A rota de importação inicial não substitui uma base Python já existente.

## Onde os dados ficam

Por padrão: python_app\data\almoxarifado.sqlite3

Para usar outro diretório, defina ALMOX_DATA_DIR antes de iniciar o servidor. O arquivo SQLite não é enviado ao Git.

## Uso em várias máquinas

Esta edição inicial escuta somente em 127.0.0.1 e usa SQLite local. Não coloque o arquivo .sqlite3 em uma pasta de rede para várias máquinas gravarem simultaneamente. Para uso multiestação, a próxima etapa deverá ser um serviço Python centralizado com autenticação, permissões e API na rede local.

## Segurança e limites desta etapa

- Os PINs existentes continuam como hashes PBKDF2-SHA256; não são convertidos em texto puro.
- O SQLite contém dados operacionais e credenciais derivadas: proteja a pasta e mantenha cópias de backup.
- A migração não apaga localStorage, IndexedDB, a pasta bkps nem os JSONs anteriores.
- Esta fase migra o ponto de entrada, o serviço local e a persistência principal para Python/SQLite. A interface e parte das regras de negócio ainda rodam no navegador; reescrever todos os módulos em Python exige etapas posteriores e testes operacionais.

## Testes

Execute: py -3 -m unittest discover -s python_app/tests -v

Os testes usam dados sintéticos e não acessam a base real.
