$ErrorActionPreference = 'Stop'
$repo = 'furiaangeel-jpg/Almox-Admin'
$branch = 'main'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$tempRoot = Join-Path $env:TEMP ('AlmoxAdminUpdate_' + [Guid]::NewGuid().ToString('N'))
$localRoot = Join-Path $env:LOCALAPPDATA 'Almox-Admin'
$backupRoot = Join-Path $localRoot ('code-backups\' + (Get-Date -Format 'yyyyMMdd_HHmmss'))
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$web = New-Object System.Net.WebClient
$web.Headers['User-Agent'] = 'Almox-Admin-Updater'
$zipPath = Join-Path $tempRoot 'source.zip'
$extractPath = Join-Path $tempRoot 'source'
$targets = @('index.html', 'src', 'assets\css', 'assets\img')

function Show-Notice([string]$message, [string]$title, $icon) {
    [System.Windows.Forms.MessageBox]::Show($message, $title, [System.Windows.Forms.MessageBoxButtons]::OK, $icon) | Out-Null
}

try {
    Add-Type -AssemblyName System.Windows.Forms
    if (-not (Test-Path (Join-Path $root 'index.html'))) {
        throw 'index.html não foi encontrado. Execute o atualizador dentro da pasta principal do Almox-Admin.'
    }

    New-Item -ItemType Directory -Path $tempRoot -Force | Out-Null
    $downloadUrl = "https://codeload.github.com/$repo/zip/refs/heads/$branch"
    $web.DownloadFile($downloadUrl, $zipPath)
    Expand-Archive -LiteralPath $zipPath -DestinationPath $extractPath -Force
    $source = Get-ChildItem -LiteralPath $extractPath -Directory | Select-Object -First 1
    if (-not $source) { throw 'O pacote baixado não contém a pasta do projeto.' }
    if (-not (Test-Path (Join-Path $source.FullName 'index.html')) -or -not (Test-Path (Join-Path $source.FullName 'src'))) {
        throw 'O pacote baixado não passou na validação dos arquivos essenciais.'
    }

    # Backup dos arquivos de programa antes da atualização. Dados e backups do usuário não são tocados.
    New-Item -ItemType Directory -Path $backupRoot -Force | Out-Null
    foreach ($relative in $targets) {
        $current = Join-Path $root $relative
        if (Test-Path -LiteralPath $current) {
            $destination = Join-Path $backupRoot $relative
            $parent = Split-Path -Parent $destination
            New-Item -ItemType Directory -Path $parent -Force | Out-Null
            Copy-Item -LiteralPath $current -Destination $destination -Recurse -Force
        }
    }

    try {
        foreach ($relative in $targets) {
            $from = Join-Path $source.FullName $relative
            $to = Join-Path $root $relative
            if (-not (Test-Path -LiteralPath $from)) { throw "Arquivo de atualização ausente: $relative" }
            if (Test-Path -LiteralPath $to) {
                Remove-Item -LiteralPath $to -Recurse -Force
            }
            $parent = Split-Path -Parent $to
            New-Item -ItemType Directory -Path $parent -Force | Out-Null
            Copy-Item -LiteralPath $from -Destination $to -Recurse -Force
        }
    } catch {
        # Restaura o código anterior se qualquer etapa falhar.
        foreach ($relative in $targets) {
            $saved = Join-Path $backupRoot $relative
            $to = Join-Path $root $relative
            if (Test-Path -LiteralPath $saved) {
                if (Test-Path -LiteralPath $to) { Remove-Item -LiteralPath $to -Recurse -Force }
                $parent = Split-Path -Parent $to
                New-Item -ItemType Directory -Path $parent -Force | Out-Null
                Copy-Item -LiteralPath $saved -Destination $to -Recurse -Force
            }
        }
        throw
    }

    $message = "Almox-Admin atualizado com sucesso!" + [Environment]::NewLine + [Environment]::NewLine + "Se o sistema já estiver aberto, atualize a página com Ctrl+F5." + [Environment]::NewLine + [Environment]::NewLine + "Cópia de segurança do código: " + $backupRoot
    Show-Notice $message 'Atualização concluída' ([System.Windows.Forms.MessageBoxIcon]::Information)
} catch {
    try {
        Add-Type -AssemblyName System.Windows.Forms -ErrorAction SilentlyContinue
        Show-Notice ("Não foi possível atualizar o Almox-Admin." + [Environment]::NewLine + [Environment]::NewLine + $_.Exception.Message) 'Atualização não concluída' ([System.Windows.Forms.MessageBoxIcon]::Error)
    } catch {}
} finally {
    if ($web) { $web.Dispose() }
    if (Test-Path -LiteralPath $tempRoot) { Remove-Item -LiteralPath $tempRoot -Recurse -Force -ErrorAction SilentlyContinue }
}
