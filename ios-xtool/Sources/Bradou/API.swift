import Foundation

// MARK: - Modelos (tolerantes: campos ausentes não quebram o app)

struct Militar: Codable, Equatable {
    let id: String
    var matricula: String?
    var nome: String?
    var nomeGuerra: String?
    var posto: String?
    var papel: String?
    var podeAcionar: Bool?
    var rotuloPapel: String?

    var exibicao: String {
        [posto, nomeGuerra ?? nome].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " ")
    }
}

struct MembroViatura: Codable, Equatable, Identifiable {
    let id: String
    var nome: String?
    var posto: String?
    var exibicao: String { [posto, nome].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " ") }
}

struct Viatura: Codable, Equatable, Identifiable {
    let id: String
    var prefixo: String
    var descricao: String?
    var membros: [MembroViatura]?
}

struct Ocorrencia: Codable, Equatable {
    var natureza: String?
    var endereco: String?
    var mensagem: String?
    var obs: String?
    var criadoPorNome: String?
}

struct APostos: Codable, Equatable {
    var n: Int
    var total: Int
}

struct Membro: Codable, Equatable, Identifiable {
    let id: String
    var nome: String?
    var posto: String?
    var ciente: Bool?
    var semConexao: Bool?

    var exibicao: String { [posto, nome].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " ") }
}

struct Acionamento: Codable, Equatable, Identifiable {
    let id: String
    var status: String?
    var rotulo: String?
    var guarnicaoNome: String?
    var viatura: String?
    var ocorrencia: Ocorrencia?
    var aPostos: APostos?
    var membrosDetalhe: [Membro]?

    static let finais: Set<String> = ["ENCERRADA"]
    var encerrado: Bool { Acionamento.finais.contains(status ?? "") }

    /// Texto lido em voz alta, igual ao do Android e do servidor.
    var textoFalado: String {
        let gu = Acionamento.soletrar(guarnicaoNome ?? "")
        var partes = ["Atenção, \(gu)", "Acionamento"]
        if let n = ocorrencia?.natureza, !n.isEmpty { partes.append(n) }
        if let e = ocorrencia?.endereco, !e.isEmpty { partes.append("Endereço: \(e)") }
        var t = partes.joined(separator: ". ") + "."
        if let m = ocorrencia?.mensagem, !m.isEmpty { t += " " + m }
        return t
    }

    /// "ABT-01" -> "A B T 01" (para a voz não ler "abt" como palavra).
    static func soletrar(_ s: String) -> String {
        s.split(whereSeparator: { $0 == "-" || $0 == " " }).map { parte -> String in
            let p = String(parte)
            if p.count <= 4, p.allSatisfy({ $0.isLetter && $0.isUppercase }) {
                return p.map(String.init).joined(separator: " ")
            }
            return p
        }.joined(separator: " ")
    }

    static func teste(para eu: Militar) -> Acionamento {
        Acionamento(id: "teste", status: "ACIONADA", rotulo: "Acionada", guarnicaoNome: "TESTE", viatura: nil,
                    ocorrencia: Ocorrencia(natureza: "Teste de alarme", endereco: nil, mensagem: "Isto é apenas um teste do \(unidade).", obs: nil, criadoPorNome: nil),
                    aPostos: APostos(n: 0, total: 1),
                    membrosDetalhe: [Membro(id: eu.id, nome: eu.nomeGuerra ?? eu.nome, posto: eu.posto, ciente: false, semConexao: false)])
    }
}

struct Estado: Codable, Equatable {
    var militar: Militar
    var minhasViaturas: [Viatura]?
    var escalado: Bool?
    var ativos: [Acionamento]
    var versao: String?
}

struct RespostaLogin: Codable {
    let token: String
    let militar: Militar
}

struct Vazio: Codable {}

struct ErroAPI: LocalizedError {
    let status: Int
    let mensagem: String
    var errorDescription: String? { mensagem }
}

// MARK: - Cliente

final class API: @unchecked Sendable {
    static let shared = API()

    /// Espera longa de até 25 s: o tempo limite precisa ser maior.
    private let sessao: URLSession = {
        let c = URLSessionConfiguration.default
        c.timeoutIntervalForRequest = 45
        c.timeoutIntervalForResource = 60
        c.waitsForConnectivity = false
        c.requestCachePolicy = .reloadIgnoringLocalCacheData
        return URLSession(configuration: c)
    }()

    var servidor: String {
        get { UserDefaults.standard.string(forKey: "servidor") ?? "" }
        set { UserDefaults.standard.set(newValue.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: "/")), forKey: "servidor") }
    }

    var token: String? {
        get { Chaveiro.ler("token") }
        set { if let v = newValue { Chaveiro.gravar("token", v) } else { Chaveiro.apagar("token") } }
    }

    /// O servidor usa isto para mostrar no painel "iPhone sem conexão" e "app vencendo".
    private var identificacao: String {
        var q = "app=ios-sideload&v=\(Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "?")"
        if let exp = Provisionamento.expiraEm { q += "&expira=\(ISO8601DateFormatter().string(from: exp))" }
        return q
    }

    func chamar<T: Decodable>(_ metodo: String, _ caminho: String, corpo: [String: Any]? = nil, tempo: TimeInterval = 15) async throws -> T {
        guard let url = URL(string: servidor + caminho), servidor.lowercased().hasPrefix("http") else {
            throw ErroAPI(status: 0, mensagem: "Endereço do servidor inválido")
        }
        var r = URLRequest(url: url, timeoutInterval: tempo)
        r.httpMethod = metodo
        r.setValue("application/json", forHTTPHeaderField: "Content-Type")
        r.setValue(identificacao, forHTTPHeaderField: "X-Bradou-App")
        if let t = token { r.setValue("Bearer \(t)", forHTTPHeaderField: "Authorization") }
        if let corpo { r.httpBody = try JSONSerialization.data(withJSONObject: corpo) }
        let (dados, resp) = try await sessao.data(for: r)
        let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            let msg = (try? JSONSerialization.jsonObject(with: dados) as? [String: Any])?["erro"] as? String
            throw ErroAPI(status: status, mensagem: msg ?? "Erro \(status) no servidor")
        }
        return try JSONDecoder().decode(T.self, from: dados)
    }

    func login(matricula: String, senha: String) async throws -> RespostaLogin {
        try await chamar("POST", "/api/login", corpo: ["matricula": matricula, "senha": senha])
    }

    /// Com `versao`, o servidor segura a resposta até algo mudar (ou `espera` segundos).
    func estado(versao: String?, espera: Int) async throws -> Estado {
        var caminho = "/api/me/estado"
        if let versao, espera > 0 {
            caminho += "?espera=\(espera)&v=\(versao.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "")"
        }
        return try await chamar("GET", caminho, tempo: TimeInterval(espera + 15))
    }

    func aPostos(_ id: String) async throws {
        let _: Vazio = try await chamar("POST", "/api/acionamentos/\(id)/ciencia")
    }

    func sair() async {
        let _: Vazio? = try? await chamar("POST", "/api/logout")
    }
}
