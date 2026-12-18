# Almox-Admin

Sistema local de gestão do almoxarifado hospitalar.

## Inicialização simples no Windows

Na pasta principal (a mesma que contém `index.html`):

- **INICIAR_ALMOX.vbs**: abre o sistema no navegador padrão sem deixar uma janela do CMD aberta.
- **ATUALIZAR_ALMOX.vbs**: baixa a versão atual da branch `main`, faz uma cópia de segurança do código e atualiza os arquivos do aplicativo.

Os scripts usam recursos nativos do Windows (Windows Script Host e PowerShell 5.1). Não exigem Python, Node.js ou um executável empacotado.

## Preservação dos dados

O atualizador substitui somente `index.html`, `src`, `assets/css` e `assets/img`. Ele **não altera** `bkps`, `comprovantes`, arquivos JSON de backup, nem o armazenamento do navegador.

**Importante:** execute o inicializador sempre a partir da mesma pasta e no mesmo perfil de navegador usados anteriormente. O armazenamento local do navegador é vinculado à origem/caminho; mover o projeto para outra pasta ou alternar entre GitHub Pages e `file://` pode fazer o navegador mostrar uma base diferente, sem que a base antiga tenha sido apagada.

Antes de atualizar, feche a aba do Almox-Admin. Ao terminar, abra novamente pelo `INICIAR_ALMOX.vbs`. O atualizador guarda uma cópia dos arquivos de programa em `%LOCALAPPDATA%\Almox-Admin\code-backups`.

## Recuperação e migração

Não importe um JSON apenas porque ele está disponível no repositório. Confira primeiro os operadores e as quantidades de registros. Mantenha cópias separadas dos backups originais e não substitua a pasta `bkps` sem validação.

A versão Python/SQLite experimental está em uma branch separada e não é necessária para abrir esta versão web.
