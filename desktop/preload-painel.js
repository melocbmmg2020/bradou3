'use strict';
// Exposto à central (página do servidor) só o que ela precisa: ler a janela do CAD.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bradouCentral', {
  lerCad: () => ipcRenderer.invoke('cad:ler'),
});
