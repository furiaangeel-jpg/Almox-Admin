$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$index = Join-Path $root 'index.html'
try {
    if (-not (Test-Path -LiteralPath $index -PathType Leaf)) {
        Add-Type -AssemblyName System.Windows.Forms
        [System.Windows.Forms.MessageBox]::Show(
            "Não encontrei index.html nesta pasta." + [Environment]::NewLine + "Extraia o projeto completo e mantenha o inicializador ao lado do index.html.",
            "Almox-Admin", 'OK', 'Warning'
        ) | Out-Null
        exit 1
    }
    # Abre o mesmo arquivo no navegador padrão; não cria uma nova base nem altera dados.
    Start-Process -FilePath $index -WorkingDirectory $root
} catch {
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show($_.Exception.Message, "Falha ao abrir Almox-Admin", 'OK', 'Error') | Out-Null
    exit 1
}
