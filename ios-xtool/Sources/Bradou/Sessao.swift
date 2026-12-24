import SwiftUI

/// Estado do app e a conexão permanente com a central.
@MainActor
final class Sessao: ObservableObject {
    static let shared = Sessao()

    @Published private(set) var logado = API.shared.token != nil
    @Published private(set) var estado: Estado?
    @Published private(set) var conectado = false
    @Published private(set) var ultimoContato: Date?
    @Published private(set) var erro: String?
    @Published var notificacoesOk = true
    @Published var centralAberta = false

    /// Escalado em uma viatura: o app fica ativo em 2º plano para receber o chamado.
    var escalado: Bool { estado?.escalado ?? UserDefaults.standard.bool(forKey: "escalado") }

    private var laco: Task<Void, Never>?
    /// Confirmados neste aparelho: não volta a tocar enquanto o servidor não atualiza.
    private var confirmados = Set(UserDefaults.standard.stringArray(forKey: "confirmados") ?? [])

    private init() {}

    // MARK: ciclo

    func iniciar() {
        guard logado else { return }
        if escalado { Manter.shared.ligar() }
        if laco == nil { laco = Task { await self.ouvir() } }
        Task { notificacoesOk = await Notificacoes.shared.autorizado() }
    }

    /// Espera longa: o servidor só responde quando algo muda (ex.: acionamento)
    /// ou a cada 25 s. Cada resposta reagenda a notificação "vigia".
    private func ouvir() async {
        var versao: String?
        var falhas = 0
        while !Task.isCancelled && logado {
            do {
                let e = try await API.shared.estado(versao: versao, espera: versao == nil ? 0 : 25)
                versao = e.versao
                falhas = 0
                conectado = true
                erro = nil
                ultimoContato = Date()
                aplicar(e)
            } catch let e as ErroAPI where e.status == 401 {
                await encerrarLocalmente()
                erro = "Sessão expirada. Entre novamente."
                return
            } catch {
                falhas += 1
                versao = nil
                if falhas >= 2 { conectado = false }
                try? await Task.sleep(nanoseconds: UInt64(min(falhas, 5)) * 2_000_000_000)
            }
        }
    }

    private func aplicar(_ e: Estado) {
        estado = e
        let escalado = e.escalado ?? false
        UserDefaults.standard.set(escalado, forKey: "escalado")
        let ativos = e.ativos.filter { !$0.encerrado }

        // "Manter vivo" (áudio silencioso) enquanto estiver numa viatura ou num chamado:
        // é o que permite tocar o alarme com o iPhone bloqueado, sem push.
        if escalado || !ativos.isEmpty {
            Manter.shared.ligar()
        } else {
            Manter.shared.desligar()
        }
        Notificacoes.shared.adiarVigia(ativa: escalado)

        // limpa confirmações de acionamentos que já acabaram
        let ids = Set(e.ativos.map(\.id))
        if !confirmados.isSubset(of: ids) {
            confirmados.formIntersection(ids)
            UserDefaults.standard.set(Array(confirmados), forKey: "confirmados")
        }

        // Alarme: algum acionamento meu ainda sem "a postos"?
        let eu = e.militar.id
        let pendente = ativos.first { a in
            !confirmados.contains(a.id) && (a.membrosDetalhe?.first { $0.id == eu }?.ciente == false)
        }
        let alarme = Alarme.shared
        if let p = pendente {
            alarme.iniciar(p)
        } else if let atual = alarme.ativo, atual.id != "teste" {
            if let novo = e.ativos.first(where: { $0.id == atual.id }), !confirmados.contains(novo.id), !novo.encerrado {
                alarme.atualizar(novo)
            } else {
                alarme.parar()
            }
        }
    }

    // MARK: ações

    func entrar(servidor: String, matricula: String, senha: String) async {
        erro = nil
        API.shared.servidor = servidor
        guard API.shared.servidor.lowercased().hasPrefix("https://") || API.shared.servidor.contains("192.168.") || API.shared.servidor.contains("localhost") else {
            erro = "Use o endereço HTTPS do servidor (ex.: https://bradou.seudominio)."
            return
        }
        do {
            let r = try await API.shared.login(matricula: matricula, senha: senha)
            API.shared.token = r.token
            logado = true
            notificacoesOk = await Notificacoes.shared.pedirPermissao()
            iniciar()
        } catch {
            erro = error.localizedDescription
        }
    }

    /// "A POSTOS": para o alarme na hora e avisa a central (com novas tentativas).
    func aPostos(_ id: String) async {
        if id == "teste" { Alarme.shared.parar(); return }
        confirmados.insert(id)
        UserDefaults.standard.set(Array(confirmados), forKey: "confirmados")
        if Alarme.shared.ativo?.id == id { Alarme.shared.parar() }
        for tentativa in 0..<5 {
            do {
                try await API.shared.aPostos(id)
                return
            } catch {
                try? await Task.sleep(nanoseconds: UInt64(tentativa + 1) * 2_000_000_000)
            }
        }
        Notificacoes.shared.aviso("⚠️ A POSTOS não chegou à central", "Sem internet? Abra o Bradou e toque em A POSTOS de novo, ou avise pelo rádio.")
        confirmados.remove(id)
    }

    func testarAlarme() {
        guard let eu = estado?.militar else { return }
        Alarme.shared.iniciar(Acionamento.teste(para: eu))
    }

    func sair() async {
        await API.shared.sair()
        await encerrarLocalmente()
    }

    private func encerrarLocalmente() async {
        laco?.cancel(); laco = nil
        Alarme.shared.parar()
        Manter.shared.desligar()
        Notificacoes.shared.adiarVigia(ativa: false)
        API.shared.token = nil
        UserDefaults.standard.set(false, forKey: "escalado")
        centralAberta = false
        estado = nil
        logado = false
        conectado = false
    }
}
