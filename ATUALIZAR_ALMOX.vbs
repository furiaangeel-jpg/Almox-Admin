Option Explicit
Dim shell, fso, folder, script, command
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
folder = fso.GetParentFolderName(WScript.ScriptFullName)
script = fso.BuildPath(folder, "Atualizar_Almox_Admin.ps1")
If Not fso.FileExists(script) Then
  MsgBox "Arquivo Atualizar_Almox_Admin.ps1 não encontrado." & vbCrLf & "Mantenha os arquivos do Almox-Admin juntos.", vbExclamation, "Almox-Admin"
  WScript.Quit 1
End If
command = "powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & script & """"
shell.Run command, 0, False
