'use strict';
/**
 * Bradou Central — programa da mesa do SOU/COBOM (Windows, Linux, macOS).
 *
 * - Abre a central de chamado em janela própria.
 * - Só fecha com a senha de um ADMINISTRADOR do Bradou (ou a senha local de
 *   emergência, se o servidor estiver fora do ar).
 * - Abre sozinho quando o computador liga (login do Windows) e, se for
 *   encerrado à força (Gerenciador de Tarefas), uma tarefa agendada o reabre
 *   em até 1 minuto.
 * - Modo "este PC é o servidor": roda o servidor do Bradou junto.
 */
const { app, BrowserWindow, ipcMain, Menu, powerMonitor, utilityProcess, shell, globalShortcut } = require('electron');
const { lerCad } = require('./cad-ocr');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');

const TAREFA_VIGIA = 'Bradou Central (vigia)';
const POR_VIGIA = process.argv.includes('--vigia');

// ---------------------------------------------------------------- instância única
const instanciaUnica = app.requestSingleInstanceLock();
if (!instanciaUnica) {
  app.exit(0); // já está aberto (é o caso normal quando a "vigia" roda a cada minuto)
}

let cfg = null;
let painel = null;
let janelaSenha = null;
let janelaConfig = null;
let servidor = null;
let podeSair = false;
let desligandoPC = false;

app.on('second-instance', (_e, argv) => {
  if (argv.includes('--vigia')) return; // checagem da vigia: não faz nada
  if (painel) {
    if (painel.isMinimized()) painel.restore();
    painel.show();
    painel.focus();
  }
});

// ---------------------------------------------------------------- configuração
const arqConfig = () => path.join(app.getPath('userData'), 'config.json');
const arqLog = () => path.join(app.getPath('userData'), 'bradou-central.log');

function lerConfig() {
  try {
    return JSON.parse(fs.readFileSync(arqConfig(), 'utf8'));
  } catch {
    return null;
  }
}

function salvarConfig(c) {
  fs.mkdirSync(path.dirname(arqConfig()), { recursive: true });
  fs.writeFileSync(arqConfig(), JSON.stringify(c, null, 2));
}

function registrar(msg) {
  try {
    fs.appendFileSync(arqLog(), `${new Date().toISOString()} ${msg}\n`);
  } catch {}
}

function hashSenha(senha, sal = crypto.randomBytes(16).toString('hex')) {
  return `${sal}:${crypto.scryptSync(senha, sal, 32).toString('hex')}`;
}

function conferirHash(senha, guardado) {
  if (!guardado) return false;
  const [sal, h] = guardado.split(':');
  const calc = crypto.scryptSync(senha, sal, 32);
  return crypto.timingSafeEqual(calc, Buffer.from(h, 'hex'));
}

const urlPainel = () => (cfg.modo === 'local' ? `http://127.0.0.1:${cfg.porta}` : cfg.servidor.replace(/\/+$/, ''));

// ---------------------------------------------------------------- início automático
function registrarInicioAutomatico() {
  if (process.platform === 'win32' || process.platform === 'darwin') {
    app.setLoginItemSettings({ openAtLogin: true, path: process.execPath, args: ['--inicio'] });
  } else if (process.platform === 'linux') {
    const dir = path.join(app.getPath('home'), '.config', 'autostart');
    const exe = process.env.APPIMAGE || process.execPath;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'bradou-central.desktop'), `[Desktop Entry]\nType=Application\nName=Bradou Central\nExec="${exe}" --inicio\nX-GNOME-Autostart-enabled=true\n`);
  }
  // Vigia: a cada minuto o Windows tenta abrir o Bradou. Se já estiver aberto,
  // a nova cópia sai na hora; se tiver sido encerrado à força, ele volta.
  if (process.platform === 'win32' && app.isPackaged) {
    execFile('schtasks', ['/Create', '/F', '/TN', TAREFA_VIGIA, '/SC', 'MINUTE', '/MO', '1', '/TR', `"${process.execPath}" --vigia`], (err) => {
      if (err) registrar(`falha ao criar tarefa vigia: ${err.message}`);
    });
  }
}

// ---------------------------------------------------------------- servidor local
function iniciarServidorLocal() {
  const raiz = app.isPackaged ? path.join(process.resourcesPath, 'servidor') : path.join(__dirname, '..', 'server');
  const dados = path.join(app.getPath('userData'), 'dados');
  fs.mkdirSync(dados, { recursive: true });
  const env = {
    ...process.env,
    BRADOU_INICIAR: '1',
    PORT: String(cfg.porta),
    DATA: path.join(dados, 'db.json'),
    PUBLIC_URL: cfg.urlPublica || '',
    ADMIN_MATRICULA: cfg.adminMatricula || 'admin',
  };
  if (cfg.adminSenhaInicial) env.ADMIN_SENHA = cfg.adminSenhaInicial; // só na 1ª vez (cria o administrador)
  servidor = utilityProcess.fork(path.join(raiz, 'src', 'index.js'), [], { env, stdio: 'pipe', serviceName: 'Bradou servidor' });
  servidor.stdout?.on('data', (d) => registrar(`[servidor] ${String(d).trim()}`));
  servidor.stderr?.on('data', (d) => registrar(`[servidor:erro] ${String(d).trim()}`));
  servidor.on('exit', (cod) => {
    registrar(`servidor saiu (código ${cod})`);
    servidor = null;
    if (!podeSair && !desligandoPC) setTimeout(iniciarServidorLocal, 3000); // reinicia sozinho
  });
  if (cfg.adminSenhaInicial) {
    // o administrador já foi criado com esta senha: não guarda mais em texto
    setTimeout(() => {
      delete cfg.adminSenhaInicial;
      salvarConfig(cfg);
    }, 5000);
  }
}

// ---------------------------------------------------------------- janelas
function abrirPainel() {
  painel = new BrowserWindow({
    width: 1400,
    height: 900,
    show: false,
    title: 'Bradou Central',
    icon: path.join(__dirname, 'icone.png'),
    backgroundColor: '#434A4F',
    webPreferences: { preload: path.join(__dirname, 'preload-painel.js'), contextIsolation: true, sandbox: true, autoplayPolicy: 'no-user-gesture-required', devTools: !app.isPackaged },
  });
  painel.once('ready-to-show', () => {
    painel.maximize();
    painel.show();
  });
  const carregar = () => painel.loadURL(urlPainel()).catch(() => {});
  // servidor ainda subindo ou fora do ar: tenta de novo
  painel.webContents.on('did-fail-load', (_e, codigo, _d, _url, principal) => {
    if (principal === false || codigo === -3) return; // -3: navegação interrompida (normal)
    painel.loadFile(path.join(__dirname, 'telas', 'sem-servidor.html'), { query: { url: urlPainel() } }).catch(() => {});
    setTimeout(carregar, 5000);
  });
  carregar();

  // links externos (mapa, OSM) abrem no navegador
  painel.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
  // F5 recarrega; sem menu e sem atalhos de desenvolvedor
  painel.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F5') {
      painel.reload();
      e.preventDefault();
    }
  });
  // alerta novo no painel (título começa com ⚠): pisca na barra de tarefas
  painel.on('page-title-updated', (_e, titulo) => {
    if (titulo.startsWith('⚠') && !painel.isFocused()) painel.flashFrame(true);
  });
  painel.on('focus', () => {
    painel.flashFrame(false);
    painel.webContents.focus(); // devolve o teclado à página (campos voltam a aceitar digitação)
  });

  // FECHAR: só com senha de administrador
  painel.on('close', (e) => {
    if (podeSair || desligandoPC) return;
    e.preventDefault();
    pedirSenha('fechar');
  });
  // Windows desligando/reiniciando: não pode travar o desligamento
  painel.on('query-session-end', () => {
    desligandoPC = true;
  });
  painel.on('session-end', () => {
    desligandoPC = true;
    registrar('Windows encerrando a sessão');
  });
}

function janelaModal(arquivo, largura, altura, consulta) {
  const w = new BrowserWindow({
    width: largura,
    height: altura,
    parent: painel || undefined,
    modal: !!painel,
    resizable: false,
    minimizable: false,
    maximizable: false,
    title: 'Bradou Central',
    icon: path.join(__dirname, 'icone.png'),
    backgroundColor: '#F1E9E2',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  });
  w.setMenu(null);
  w.loadFile(path.join(__dirname, 'telas', arquivo), { query: consulta || {} });
  return w;
}

function pedirSenha(motivo) {
  if (janelaSenha) return janelaSenha.focus();
  janelaSenha = janelaModal('senha.html', 440, 540, { motivo, modo: cfg.modo });
  janelaSenha.on('closed', () => (janelaSenha = null));
}

function abrirConfiguracao(primeira) {
  return new Promise((ok) => {
    janelaConfig = janelaModal('config.html', 620, 840, { primeira: primeira ? '1' : '0' });
    janelaConfig.on('closed', () => {
      janelaConfig = null;
      ok();
    });
  });
}

// ---------------------------------------------------------------- CAD (F9)
let lendoCad = false;
async function lerCadParaPainel(origem) {
  if (lendoCad || !painel) return { ok: false, erro: 'leitura em andamento' };
  lendoCad = true;
  try {
    const r = await lerCad(app.getPath('temp'));
    registrar(`leitura do CAD (${origem}): ${r.ok ? 'ok' : r.erro}`);
    return r;
  } finally {
    lendoCad = false;
  }
}
ipcMain.handle('cad:ler', () => lerCadParaPainel('botão'));

function registrarF9() {
  // F9 funciona com o CAD na frente: lê a janela e traz a central com os campos preenchidos
  const ok = globalShortcut.register('F9', async () => {
    const r = await lerCadParaPainel('F9');
    if (!painel) return;
    if (painel.isMinimized()) painel.restore();
    painel.show();
    painel.focus();
    painel.webContents.executeJavaScript(`window.bradouCad && window.bradouCad(${JSON.stringify(r)})`).catch(() => {});
  });
  if (!ok) registrar('F9 já está em uso por outro programa: use o botão "Ler do CAD" na central');
}
app.on('will-quit', () => globalShortcut.unregisterAll());

// ---------------------------------------------------------------- IPC
ipcMain.handle('config:ler', () => {
  const c = cfg || lerConfig() || {};
  return { modo: c.modo || 'local', servidor: c.servidor || '', porta: c.porta || 8080, urlPublica: c.urlPublica || '', adminMatricula: c.adminMatricula || 'admin', primeira: !c.modo };
});

ipcMain.handle('config:salvar', (_e, d) => {
  const anterior = lerConfig();
  const modo = d.modo === 'remoto' ? 'remoto' : 'local';
  if (modo === 'remoto' && !/^https?:\/\/.+/i.test(d.servidor || '')) return { erro: 'Informe o endereço do servidor (https://...)' };
  const porta = Number(d.porta) || 8080;
  if (porta < 1 || porta > 65535) return { erro: 'Porta inválida' };
  if (!anterior && String(d.senha || '').length < 8) return { erro: 'A senha do administrador deve ter ao menos 8 caracteres' };
  if (d.senha && d.senha !== d.confirmar) return { erro: 'As senhas não conferem' };
  const novo = {
    ...(anterior || {}),
    modo,
    servidor: (d.servidor || '').trim(),
    porta,
    urlPublica: (d.urlPublica || '').trim(),
    adminMatricula: (d.adminMatricula || 'admin').trim(),
  };
  if (d.senha) {
    novo.senhaLocal = hashSenha(d.senha); // senha de emergência para fechar (servidor fora do ar)
    if (!anterior && modo === 'local') novo.adminSenhaInicial = d.senha;
  }
  salvarConfig(novo);
  registrar(`configuração salva (modo ${modo})`);
  if (anterior) {
    // reconfiguração: reinicia o programa com a nova configuração
    podeSair = true;
    app.relaunch({ args: ['--inicio'] });
    app.exit(0);
  } else {
    cfg = novo;
    janelaConfig?.close();
  }
  return { ok: true };
});

ipcMain.handle('senha:conferir', async (_e, { matricula, senha, acao }) => {
  const r = await conferirAdministrador(String(matricula || ''), String(senha || ''));
  if (!r.ok) {
    registrar(`senha recusada para "${acao}" (matrícula ${matricula})`);
    return r;
  }
  registrar(`${acao} autorizado por ${r.quem}`);
  if (acao === 'reconfigurar') {
    janelaSenha?.close();
    abrirConfiguracao(false);
    return { ok: true };
  }
  // fechar: a "vigia" não reabre até o próximo login/início manual
  cfg.fechadoPeloAdmin = true;
  salvarConfig(cfg);
  podeSair = true;
  app.quit();
  return { ok: true };
});

ipcMain.handle('senha:cancelar', () => janelaSenha?.close());

/** Administrador do Bradou (conferido no servidor) ou senha local de emergência. */
async function conferirAdministrador(matricula, senha) {
  try {
    const ctl = AbortSignal.timeout(6000);
    const r = await fetch(`${urlPainel()}/api/conferir-admin`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ matricula, senha }), signal: ctl });
    if (r.ok) {
      const d = await r.json();
      if (d.admin) return { ok: true, quem: `${d.matricula} (servidor)` };
      return { ok: false, msg: 'Essa conta não é de ADMINISTRADOR.' };
    }
    if (r.status === 401) {
      if (conferirHash(senha, cfg.senhaLocal)) return { ok: true, quem: 'senha local' };
      return { ok: false, msg: 'Usuário ou senha inválida.' };
    }
  } catch {
    /* servidor fora do ar: cai na senha local */
  }
  if (conferirHash(senha, cfg.senhaLocal)) return { ok: true, quem: 'senha local (servidor indisponível)' };
  return { ok: false, msg: 'Servidor indisponível e senha local incorreta.' };
}

// ---------------------------------------------------------------- ciclo de vida
app.on('before-quit', (e) => {
  if (podeSair || desligandoPC) {
    if (servidor) servidor.kill();
    return;
  }
  e.preventDefault();
  pedirSenha('fechar');
});

app.on('window-all-closed', () => {
  if (podeSair || desligandoPC) app.quit();
});

app.whenReady().then(async () => {
  if (!instanciaUnica) return;
  Menu.setApplicationMenu(null);
  cfg = lerConfig();

  if (POR_VIGIA && cfg && cfg.fechadoPeloAdmin) {
    // fechado por um administrador: a vigia respeita até o próximo início normal
    podeSair = true;
    return app.exit(0);
  }
  if (!cfg) {
    await abrirConfiguracao(true);
    cfg = lerConfig();
    if (!cfg) {
      podeSair = true;
      return app.exit(0); // configuração cancelada
    }
  }
  if (cfg.fechadoPeloAdmin) {
    delete cfg.fechadoPeloAdmin;
    salvarConfig(cfg);
  }
  registrar(`iniciado ${POR_VIGIA ? 'pela vigia (tinha sido encerrado)' : process.argv.includes('--inicio') ? 'com o computador' : 'manualmente'}`);

  registrarInicioAutomatico();
  if (cfg.modo === 'local') iniciarServidorLocal();
  abrirPainel();
  registrarF9();

  powerMonitor.on('shutdown', () => {
    desligandoPC = true; // Linux/macOS desligando
    app.quit();
  });
});
