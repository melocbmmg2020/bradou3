; Remove a tarefa "vigia" (reabre o Bradou se for encerrado) ao desinstalar.
!macro customUnInstall
  nsExec::Exec 'schtasks /Delete /TN "Bradou Central (vigia)" /F'
!macroend
