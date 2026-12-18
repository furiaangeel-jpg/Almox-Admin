using System;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Windows.Forms;

internal static class AlmoxUpdater
{
    private static readonly string[] Targets = { "index.html", "src", Path.Combine("assets", "css"), Path.Combine("assets", "img") };
    private const string RepoZip = "https://codeload.github.com/furiaangeel-jpg/Almox-Admin/zip/refs/heads/main";

    [STAThread]
    private static void Main()
    {
        string root = AppDomain.CurrentDomain.BaseDirectory;
        if (!File.Exists(Path.Combine(root, "index.html")))
        {
            MessageBox.Show("Coloque Atualizador_Almox.exe na mesma pasta do index.html do Almox-Admin.",
                "Almox-Admin - Atualizador", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }

        DialogResult answer = MessageBox.Show(
            "Deseja procurar e instalar a versão mais recente do Almox-Admin?\n\n" +
            "Os dados do navegador, a pasta bkps, os comprovantes e os arquivos JSON não serão substituídos.\n\n" +
            "Feche a aba do sistema antes de continuar.",
            "Atualizador do Almox-Admin", MessageBoxButtons.YesNo, MessageBoxIcon.Question);
        if (answer != DialogResult.Yes) return;

        string temp = Path.Combine(Path.GetTempPath(), "AlmoxUpdate_" + Guid.NewGuid().ToString("N"));
        string backup = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Almox-Admin", "code-backups", DateTime.Now.ToString("yyyyMMdd_HHmmss"));
        string extracted = Path.Combine(temp, "source");
        string zip = Path.Combine(temp, "source.zip");
        bool backupReady = false;

        try
        {
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            Directory.CreateDirectory(temp);
            using (WebClient client = new WebClient())
            {
                client.Headers.Add("User-Agent", "Almox-Admin-Updater");
                client.DownloadFile(RepoZip, zip);
            }
            ZipFile.ExtractToDirectory(zip, extracted);

            string[] dirs = Directory.GetDirectories(extracted);
            if (dirs.Length == 0) throw new Exception("O pacote baixado está vazio.");
            string source = dirs[0];
            if (!File.Exists(Path.Combine(source, "index.html")) || !Directory.Exists(Path.Combine(source, "src")))
                throw new Exception("A atualização não passou na validação dos arquivos essenciais.");

            Directory.CreateDirectory(backup);
            foreach (string relative in Targets)
            {
                string current = Path.Combine(root, relative);
                if (File.Exists(current))
                {
                    string saved = Path.Combine(backup, relative);
                    Directory.CreateDirectory(Path.GetDirectoryName(saved));
                    File.Copy(current, saved, true);
                }
                else if (Directory.Exists(current))
                {
                    string saved = Path.Combine(backup, relative);
                    Directory.CreateDirectory(Path.GetDirectoryName(saved));
                    CopyDirectory(current, saved);
                }
            }
            backupReady = true;

            try
            {
                foreach (string relative in Targets)
                {
                    string from = Path.Combine(source, relative);
                    string to = Path.Combine(root, relative);
                    if (!File.Exists(from) && !Directory.Exists(from))
                        throw new Exception("Arquivo da atualização ausente: " + relative);
                    if (Directory.Exists(to)) Directory.Delete(to, true);
                    if (File.Exists(to)) File.Delete(to);
                    Directory.CreateDirectory(Path.GetDirectoryName(to));
                    if (Directory.Exists(from)) CopyDirectory(from, to);
                    else File.Copy(from, to, true);
                }
            }
            catch
            {
                Restore(root, backup);
                throw;
            }

            MessageBox.Show("Almox-Admin atualizado com sucesso!\n\n" +
                "Abra novamente o Almox-Admin.exe.\n\nCópia de segurança do código:\n" + backup,
                "Atualização concluída", MessageBoxButtons.OK, MessageBoxIcon.Information);
        }
        catch (Exception ex)
        {
            if (backupReady)
            {
                try { Restore(root, backup); } catch { }
            }
            MessageBox.Show("Não foi possível concluir a atualização.\n\n" + ex.Message,
                "Atualizador do Almox-Admin", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        finally
        {
            try { if (Directory.Exists(temp)) Directory.Delete(temp, true); } catch { }
        }
    }

    private static void CopyDirectory(string source, string destination)
    {
        Directory.CreateDirectory(destination);
        foreach (string file in Directory.GetFiles(source))
            File.Copy(file, Path.Combine(destination, Path.GetFileName(file)), true);
        foreach (string dir in Directory.GetDirectories(source))
            CopyDirectory(dir, Path.Combine(destination, Path.GetFileName(dir)));
    }

    private static void Restore(string root, string backup)
    {
        foreach (string relative in Targets)
        {
            string saved = Path.Combine(backup, relative);
            string target = Path.Combine(root, relative);
            if (Directory.Exists(target)) Directory.Delete(target, true);
            if (File.Exists(target)) File.Delete(target);
            if (Directory.Exists(saved)) CopyDirectory(saved, target);
            else if (File.Exists(saved))
            {
                Directory.CreateDirectory(Path.GetDirectoryName(target));
                File.Copy(saved, target, true);
            }
        }
    }
}
