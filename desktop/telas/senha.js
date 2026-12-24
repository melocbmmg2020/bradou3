'use strict';
const f = document.getElementById('f');
const erro = document.getElementById('erro');

async function enviar(acao) {
  erro.textContent = '';
  const r = await window.bradou.conferirSenha({ matricula: f.matricula.value, senha: f.senha.value, acao });
  if (!r.ok) {
    erro.textContent = r.msg || 'Senha recusada';
    f.senha.value = '';
    f.senha.focus();
  }
}

f.addEventListener('submit', (e) => {
  e.preventDefault();
  enviar('fechar');
});
document.getElementById('reconfigurar').addEventListener('click', () => enviar('reconfigurar'));
document.getElementById('cancelar').addEventListener('click', () => window.bradou.cancelarSenha());
document.addEventListener('keydown', (e) => e.key === 'Escape' && window.bradou.cancelarSenha());
