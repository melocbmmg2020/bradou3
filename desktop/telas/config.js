'use strict';
const f = document.getElementById('f');
const erro = document.getElementById('erro');

function alternar() {
  const remoto = f.modo.value === 'remoto';
  document.getElementById('bloco-local').hidden = remoto;
  document.getElementById('bloco-remoto').hidden = !remoto;
}
f.addEventListener('change', alternar);

window.bradou.lerConfig().then((c) => {
  f.modo.value = c.modo;
  f.porta.value = c.porta;
  f.urlPublica.value = c.urlPublica;
  f.servidor.value = c.servidor;
  f.adminMatricula.value = c.adminMatricula;
  if (!c.primeira) {
    document.getElementById('rot-senha').textContent = 'Nova senha local de emergência (deixe em branco para manter)';
    document.querySelector('button[type=submit]').textContent = 'SALVAR E REINICIAR';
  }
  alternar();
});

f.addEventListener('submit', async (e) => {
  e.preventDefault();
  erro.textContent = '';
  const d = Object.fromEntries(new FormData(f));
  const r = await window.bradou.salvarConfig(d);
  if (r && r.erro) erro.textContent = r.erro;
});
