# Almox Kanban Sync (Extensão Chrome / Edge)

Extensão interna (Manifest V3) para coletar todas as páginas do Kanban de Compras na sessão já autenticada do navegador e entregar automaticamente ao **Almox-Admin** em 1 clique.

## Como instalar nos computadores do almoxarifado (1 única vez)

1. Abra o navegador da estação:
   - **Microsoft Edge:** acesse `edge://extensions`
   - **Google Chrome:** acesse `chrome://extensions`
2. Ative a chave **Modo do desenvolvedor** (*Developer mode*).
3. Clique em **Carregar sem compactação** (*Load unpacked*) e selecione esta pasta `extension/`.
4. **Importante se o Almox-Admin for aberto direto do arquivo (`file:///.../index.html`):**
   - Clique em **Detalhes** na extensão **Almox Kanban Sync**.
   - Ative a opção **Permitir acesso a URLs de arquivo** (*Allow access to file URLs*).

## Como usar no dia a dia

1. Deixe o **Kanban de Compras** aberto e logado em uma aba do navegador.
2. No **Almox-Admin**, vá na aba **Estoque** e clique em **Sincronizar Kanban**.
   - A extensão detecta a aba do Kanban, busca todas as páginas em lotes paralelos (~2–3 segundos) e atualiza os saldos e OCs automaticamente sem abrir DevTools nem baixar arquivos.
3. Opcionalmente, clique no ícone da extensão na barra do navegador para ajustar `Estoque ID` (padrão `143`), filtro de URL ou ativar a opção **Sincronizar automaticamente ao abrir o Almox-Admin**.
