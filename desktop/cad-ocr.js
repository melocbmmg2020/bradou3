'use strict';
/**
 * F9: fotografa a janela do CAD (SIDS) e lê o texto com o reconhecimento de
 * texto que já vem no Windows 10/11 (Windows.Media.Ocr), sem instalar nada.
 * Só lê a tela: não clica nem digita nada no CAD.
 */
const { desktopCapturer } = require('electron');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SCRIPT = String.raw`
param([string]$Imagem)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation` + '`' + String.raw`1' })[0]
function Aguardar($op, [Type]$tipo) { $t = $asTask.MakeGenericMethod($tipo).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
$arq = Aguardar ([Windows.Storage.StorageFile]::GetFileFromPathAsync($Imagem)) ([Windows.Storage.StorageFile])
$fluxo = Aguardar ($arq.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$dec = Aguardar ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($fluxo)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bmp = Aguardar ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$lingua = [Windows.Globalization.Language]::new('pt-BR')
if ([Windows.Media.Ocr.OcrEngine]::IsLanguageSupported($lingua)) { $motor = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lingua) } else { $motor = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
if ($null -eq $motor) { throw 'O Windows deste PC não tem o reconhecimento de texto instalado.' }
$res = Aguardar ($motor.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
$fluxo.Dispose()
$res.Lines | ForEach-Object { $_.Text }
`;

/** Escolhe a janela: "Detalhes da Chamada" (aberta ao clicar na viatura) ou a janela principal do CAD. */
function escolherJanela(fontes) {
  const nome = (f) => String(f.name || '');
  return (
    fontes.find((f) => /Detalhes da Chamada/i.test(nome(f))) ||
    fontes.find((f) => /Despacho de Emerg|^CAD\b|SIDS/i.test(nome(f))) ||
    null
  );
}

async function lerCad(pastaTemp) {
  if (process.platform !== 'win32') return { ok: false, erro: 'a leitura do CAD só funciona no Windows' };
  // 2600 px é o máximo do reconhecimento do Windows; janelas menores são ampliadas (texto fica mais legível)
  const fontes = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 2600, height: 2600 } });
  const janela = escolherJanela(fontes);
  if (!janela) return { ok: false, erro: 'janela do CAD não encontrada. Deixe o CAD aberto (não minimizado), clique na viatura empenhada e aperte F9.' };
  if (janela.thumbnail.isEmpty()) return { ok: false, erro: 'a janela do CAD está minimizada. Abra-a na tela e aperte F9 de novo.' };
  const pasta = pastaTemp || os.tmpdir();
  const img = path.join(pasta, 'bradou-cad.png');
  const ps1 = path.join(pasta, 'bradou-ocr.ps1');
  fs.writeFileSync(img, janela.thumbnail.toPNG());
  fs.writeFileSync(ps1, '\ufeff' + SCRIPT, 'utf8');
  try {
    const texto = await new Promise((ok, falha) =>
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ps1, '-Imagem', img], { timeout: 25000, windowsHide: true, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }, (err, saida, erroTxt) =>
        err ? falha(new Error(String(erroTxt || err.message).split('\n').find((l) => l.trim()) || 'falha no reconhecimento de texto')) : ok(saida),
      ),
    );
    return { ok: true, janela: janela.name, texto: texto.trim() };
  } catch (e) {
    return { ok: false, erro: e.message };
  } finally {
    fs.rm(img, { force: true }, () => {}); // a imagem tem dados da ocorrência: não fica no disco
  }
}

module.exports = { lerCad, escolherJanela };
