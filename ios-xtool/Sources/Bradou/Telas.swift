import SwiftUI
import WebKit

// MARK: - Raiz

struct Raiz: View {
    @EnvironmentObject var sessao: Sessao
    @EnvironmentObject var alarme: Alarme

    var body: some View {
        ZStack {
            Cor.offWhite.ignoresSafeArea()
            if !sessao.logado { LoginView() }
            else if sessao.centralAberta, sessao.estado?.militar.podeAcionar == true { CentralView() }
            else { InicioView() }
            VolumeOculto().frame(width: 1, height: 1).opacity(0.01)
        }
        .preferredColorScheme(.light)
        .fullScreenCover(item: Binding(get: { alarme.ativo }, set: { _ in })) { a in
            AlarmeView(acionamento: a)
        }
    }
}

// MARK: - Login

struct LoginView: View {
    @EnvironmentObject var sessao: Sessao
    @State private var servidor = API.shared.servidor.isEmpty ? "https://" : API.shared.servidor
    @State private var matricula = ""
    @State private var senha = ""
    @State private var entrando = false

    var body: some View {
        VStack(spacing: 0) {
            Cabecalho(subtitulo: "CHAMADO DAS GUARNIÇÕES · \(unidade)")
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    rotulo("SERVIDOR DA CENTRAL")
                    TextField("https://bradou.seudominio", text: $servidor)
                        .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL).campo()
                    rotulo("NÚMERO DE BOMBEIRO")
                    TextField("Ex.: 1234567", text: $matricula)
                        .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.numberPad).campo()
                    rotulo("SENHA · 4 PRIMEIROS NÚMEROS DO CPF")
                    SecureField("••••", text: $senha).keyboardType(.numberPad).campo()
                    if let e = sessao.erro { Text(e).foregroundStyle(Cor.vermelho).font(.callout.bold()) }
                    Button {
                        entrando = true
                        Task {
                            await sessao.entrar(servidor: servidor, matricula: matricula, senha: senha)
                            entrando = false
                        }
                    } label: {
                        Text(entrando ? "ENTRANDO…" : "ENTRAR").botaoGrande(Cor.laranja1)
                    }
                    .disabled(entrando || matricula.isEmpty || senha.isEmpty)
                    Text("Versão para iPhone instalada sem App Store. Enquanto você estiver escalado numa viatura, ela fica conectada à central o tempo todo para tocar o alarme. Não há rastreamento de localização.")
                        .font(.footnote).foregroundStyle(Cor.cinza2)
                }
                .padding(20)
            }
        }
    }
}

// MARK: - Início

struct InicioView: View {
    @EnvironmentObject var sessao: Sessao
    @Environment(\.openURL) private var abrir

    var body: some View {
        VStack(spacing: 0) {
            Cabecalho()
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if let e = sessao.estado {
                        Text(e.militar.exibicao).font(.title2.bold()).foregroundStyle(Cor.cinza1)
                        Text("Nº \(e.militar.matricula ?? "") · \(e.militar.rotuloPapel ?? "Militar")").font(.footnote).foregroundStyle(Cor.cinza2)
                        if e.militar.podeAcionar == true {
                            Button { sessao.centralAberta = true } label: {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text("🚨 CENTRAL").font(.system(size: 24, weight: .black))
                                    Text("Acionar viaturas, cadastrar militares, importar o planejamento (PDF)").font(.footnote).multilineTextAlignment(.leading)
                                }
                                .foregroundStyle(.white).frame(maxWidth: .infinity, alignment: .leading).padding(16)
                                .background(Cor.laranja1, in: RoundedRectangle(cornerRadius: 10))
                            }
                        }
                    }
                    conexao
                    pendencias
                    if let e = sessao.estado {
                        ForEach(e.ativos.filter { !$0.encerrado }) { a in CartaoAcionamento(acionamento: a, eu: e.militar.id) }
                        Text("MINHA VIATURA HOJE").font(.caption.bold()).foregroundStyle(Cor.cinza2).padding(.top, 6)
                        if let vs = e.minhasViaturas, !vs.isEmpty {
                            ForEach(vs) { v in
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(v.prefixo).font(.title2.weight(.black)) + Text("  \(v.descricao ?? "")").font(.footnote).foregroundColor(Cor.cinza2)
                                    ForEach(v.membros ?? []) { m in Text("• \(m.exibicao)\(m.id == e.militar.id ? " (você)" : "")") }
                                }
                                .frame(maxWidth: .infinity, alignment: .leading).padding(12)
                                .background(.white, in: RoundedRectangle(cornerRadius: 10))
                            }
                        } else {
                            Text("Você não está escalado em nenhuma viatura. Fora de viatura o app não fica ativo em 2º plano.").font(.footnote).foregroundStyle(Cor.cinza2)
                        }
                    }
                    Button { sessao.testarAlarme() } label: { Text("🔊 TESTAR ALARME").botaoGrande(Cor.cinza1) }
                    Text("Importante: NÃO feche o Bradou deslizando na lista de apps abertos. Pode bloquear o iPhone normalmente. Deixe o volume alto.")
                        .font(.footnote).foregroundStyle(Cor.cinza2)
                    Button(role: .destructive) { Task { await sessao.sair() } } label: { Text("Sair da conta").frame(maxWidth: .infinity) }
                        .padding(.top, 8)
                }
                .padding(16)
            }
            .refreshable { sessao.iniciar() }
        }
    }

    private var conexao: some View {
        HStack(spacing: 8) {
            Circle().fill(sessao.conectado ? Cor.verde : Cor.vermelho).frame(width: 10, height: 10)
            Text(sessao.conectado ? "Conectado à central" : "SEM CONEXÃO com a central").font(.footnote.bold())
            Spacer()
            if let t = sessao.ultimoContato { Text(t, style: .time).font(.footnote).foregroundStyle(Cor.cinza2) }
        }
        .foregroundStyle(sessao.conectado ? Cor.cinza1 : Cor.vermelho)
    }

    @ViewBuilder private var pendencias: some View {
        let itens = listaPendencias()
        if !itens.isEmpty {
            Button {
                if let url = URL(string: UIApplication.openSettingsURLString) { abrir(url) }
            } label: {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(itens, id: \.self) { Text("⚠ \($0)").font(.callout.bold()).multilineTextAlignment(.leading) }
                    Text("Toque para corrigir nos Ajustes").font(.footnote)
                }
                .foregroundStyle(Color(hex: 0x7A4A00))
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(12)
                .background(Color(hex: 0xFFF4E0), in: RoundedRectangle(cornerRadius: 8))
            }
        }
    }

    private func listaPendencias() -> [String] {
        var l: [String] = []
        if !sessao.notificacoesOk { l.append("Notificações desativadas: permita para o Bradou") }
        if let exp = Provisionamento.expiraEm {
            let h = exp.timeIntervalSinceNow / 3600
            if h < 48 { l.append(h <= 0 ? "O app VENCEU: renove no SideStore" : "O app vence em \(Int(h.rounded(.up))) h: renove no SideStore") }
        }
        return l
    }
}

struct CartaoAcionamento: View {
    @EnvironmentObject var sessao: Sessao
    @Environment(\.openURL) private var abrir
    let acionamento: Acionamento
    let eu: String

    var body: some View {
        let a = acionamento
        let meu = a.membrosDetalhe?.first { $0.id == eu }
        let titulo = [a.guarnicaoNome, a.viatura].compactMap { $0 }.joined(separator: " · ")
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(titulo).font(.headline.bold())
                Spacer()
                Text(a.rotulo ?? a.status ?? "").font(.caption.bold()).foregroundStyle(.white)
                    .padding(.horizontal, 8).padding(.vertical, 4).background(Cor.status(a.status), in: Capsule())
            }
            Text(a.ocorrencia?.natureza ?? "").font(.title3.bold()).foregroundStyle(Cor.vermelho)
            if let m = a.ocorrencia?.mensagem, !m.isEmpty { Text("🔊 \(m)").font(.callout) }
            ListaAPostos(acionamento: a)
            if meu?.ciente == false {
                Button { Task { await sessao.aPostos(a.id) } } label: { Text("✅ A POSTOS").botaoGrande(Cor.verde) }
            }
        }
        .padding(14)
        .background(.white, in: RoundedRectangle(cornerRadius: 10))
        .overlay(alignment: .leading) { Rectangle().fill(Cor.status(a.status)).frame(width: 5) }
    }
}

/// "A POSTOS 2/4" e quem falta — todos sabem se a guarnição inteira acordou.
struct ListaAPostos: View {
    let acionamento: Acionamento
    var claro = false

    static func icone(_ m: Membro) -> String {
        if m.ciente == true { return "✅" }
        return m.semConexao == true ? "📵" : "⏳"
    }

    var body: some View {
        let ap = acionamento.aPostos ?? APostos(n: 0, total: 0)
        let todos = ap.total > 0 && ap.n == ap.total
        VStack(alignment: .leading, spacing: 4) {
            Text(todos ? "✅ TODOS A POSTOS (\(ap.n)/\(ap.total))" : "⏳ A POSTOS \(ap.n)/\(ap.total)")
                .font(.headline.weight(.black))
                .foregroundStyle(claro ? .white : (todos ? Cor.verde : Color(hex: 0x8A5A00)))
            ForEach(acionamento.membrosDetalhe ?? []) { m in
                Text(ListaAPostos.icone(m) + " " + m.exibicao)
                    .font(.callout).foregroundStyle(claro ? .white : Cor.cinza1)
            }
        }
    }
}

// MARK: - Tela de alarme

struct AlarmeView: View {
    @EnvironmentObject var sessao: Sessao
    @Environment(\.scenePhase) private var fase
    let acionamento: Acionamento
    @State private var aceso = false
    private let pisca = Timer.publish(every: 0.35, on: .main, in: .common).autoconnect()

    var body: some View {
        let a = acionamento
        ZStack {
            (aceso ? Color.white : Cor.vermelho).ignoresSafeArea()
            VStack(spacing: 14) {
                Text(a.id == "teste" ? "TESTE DE ALARME" : "ACIONAMENTO").font(.system(size: 34, weight: .black))
                Text([a.guarnicaoNome, a.viatura].compactMap { $0 }.joined(separator: " ")).font(.title.bold())
                Text(a.ocorrencia?.natureza ?? "").font(.system(size: 30, weight: .heavy)).multilineTextAlignment(.center)
                if let e = a.ocorrencia?.endereco { Text(e).font(.title3.bold()).multilineTextAlignment(.center) }
                if let m = a.ocorrencia?.mensagem, !m.isEmpty { Text(m).font(.headline).multilineTextAlignment(.center) }
                ListaAPostos(acionamento: a, claro: !aceso)
                    .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                    .background((aceso ? Cor.cinza1 : Color.black).opacity(aceso ? 0.08 : 0.25), in: RoundedRectangle(cornerRadius: 10))
                Spacer()
                Button { Task { await sessao.aPostos(a.id) } } label: {
                    Text("✅ A POSTOS").font(.system(size: 36, weight: .black)).foregroundStyle(.white)
                        .frame(maxWidth: .infinity, minHeight: 110)
                        .background(Cor.verde, in: RoundedRectangle(cornerRadius: 16))
                }
            }
            .foregroundStyle(aceso ? Cor.vermelho : .white)
            .padding(20)
        }
        .onReceive(pisca) { _ in
            aceso.toggle()
            // lanterna só com o app em primeiro plano (o iOS não deixa no bloqueio)
            Lanterna.definir(fase == .active && aceso)
        }
        .onAppear { UIApplication.shared.isIdleTimerDisabled = true }
        .onDisappear {
            UIApplication.shared.isIdleTimerDisabled = false
            Lanterna.definir(false)
        }
    }
}

// MARK: - Estilos

private func rotulo(_ t: String) -> some View {
    Text(t).font(.caption.weight(.heavy)).foregroundStyle(Cor.cinza2)
}

extension View {
    func campo() -> some View {
        padding(12).background(.white, in: RoundedRectangle(cornerRadius: 6))
            .overlay(RoundedRectangle(cornerRadius: 6).stroke(Cor.cinza2.opacity(0.3)))
    }
}

extension Text {
    func botaoGrande(_ cor: Color) -> some View {
        font(.system(size: 18, weight: .black)).foregroundStyle(.white)
            .frame(maxWidth: .infinity, minHeight: 52)
            .background(cor, in: RoundedRectangle(cornerRadius: 10))
    }
}

// MARK: - Central (CBU / Sub-CBU / Oficial)

/// A mesma central do PC, dentro do app, já com o acesso de quem está logado
/// (o token vai depois do "#", que não sai do aparelho para o servidor).
struct CentralView: View {
    @EnvironmentObject var sessao: Sessao

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Button("‹ Meus chamados") { sessao.centralAberta = false }.foregroundStyle(.white).font(.headline)
                Spacer()
                Text("CENTRAL").font(.caption.weight(.black)).foregroundStyle(Cor.laranja2)
            }
            .padding(12).background(Cor.cinza1)
            Rectangle().fill(Cor.laranja1).frame(height: 4)
            if let url = URL(string: "\(API.shared.servidor)/#t=\(API.shared.token ?? "")") {
                PaginaWeb(url: url)
            }
        }
    }
}

struct PaginaWeb: UIViewRepresentable {
    let url: URL
    func makeUIView(context: Context) -> WKWebView {
        let w = WKWebView(frame: .zero, configuration: WKWebViewConfiguration())
        w.allowsBackForwardNavigationGestures = false
        w.load(URLRequest(url: url))
        return w
    }
    func updateUIView(_ uiView: WKWebView, context: Context) {}
}
