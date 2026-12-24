'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bradou', {
  lerConfig: () => ipcRenderer.invoke('config:ler'),
  salvarConfig: (d) => ipcRenderer.invoke('config:salvar', d),
  conferirSenha: (d) => ipcRenderer.invoke('senha:conferir', d),
  cancelarSenha: () => ipcRenderer.invoke('senha:cancelar'),
});
