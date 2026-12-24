// As tarefas de 2º plano precisam ser definidas antes de tudo: o sistema pode
// carregar o app apenas para executá-las (app fechado / tela bloqueada).
import './src/tarefas';
import { registerRootComponent } from 'expo';
import App from './App';

registerRootComponent(App);
