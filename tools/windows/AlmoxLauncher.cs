using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

internal static class AlmoxLauncher
{
    [STAThread]
    private static void Main()
    {
        string root = AppDomain.CurrentDomain.BaseDirectory;
        string index = Path.Combine(root, "index.html");
        if (!File.Exists(index))
        {
            MessageBox.Show(
                "Não encontrei o arquivo index.html.\n\nColoque o Almox-Admin.exe na pasta principal do sistema, ao lado do index.html.",
                "Almox-Admin", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }

        try
        {
            Process.Start(new ProcessStartInfo(index) { UseShellExecute = true, WorkingDirectory = root });
        }
        catch (Exception ex)
        {
            MessageBox.Show("Não foi possível abrir o Almox-Admin.\n\n" + ex.Message,
                "Almox-Admin", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }
}
