# Almox-Admin

Sistema local de gestão do almoxarifado hospitalar.

## Windows — somente dois executáveis

Baixe os dois arquivos na seção **Releases** do GitHub:

- **Almox-Admin.exe** — abre o sistema no navegador padrão, sem janela do CMD.
- **Atualizador_Almox.exe** — verifica a versão publicada no GitHub e atualiza os arquivos do aplicativo.

Página de downloads: https://github.com/furiaangeel-jpg/Almox-Admin/releases/latest

Coloque os dois executáveis na pasta principal da sua cópia atual do Almox-Admin, ao lado de `index.html`. Não mova a pasta do sistema que já contém seus dados locais. Depois, use somente os dois executáveis.

O projeto compila os executáveis automaticamente pelo GitHub Actions. O computador que vai usar o sistema não precisa ter Python ou Node.js instalados.

## Proteção dos dados

O atualizador substitui somente `index.html`, `src`, `assets/css` e `assets/img`. Ele não substitui a pasta `bkps`, a pasta `comprovantes`, arquivos JSON de backup nem o armazenamento do navegador. Antes de atualizar, fecha a aba do sistema; ao terminar, abra novamente pelo `Almox-Admin.exe`.

Antes de qualquer atualização, o atualizador cria uma cópia dos arquivos do programa em `%LOCALAPPDATA%\Almox-Admin\code-backups` e tenta restaurar o código anterior se a substituição falhar.

**Atenção:** os registros da versão web ficam no armazenamento do navegador, associado ao caminho/origem e ao perfil do navegador. Mover o projeto para outra pasta ou alternar entre `file://` e GitHub Pages pode fazer o navegador abrir uma base diferente. Por isso, coloque os executáveis na pasta original que já contém o `index.html` usado com os registros atuais. Não importe um JSON sem antes conferir operadores e quantidades de registros.

A versão Python/SQLite experimental não é necessária para esta versão web.
