import AVFoundation
import MediaPlayer
import Security
import SwiftUI
import UserNotifications

// MARK: - Chaveiro (token da sessão)

/// Acessível "depois do primeiro desbloqueio": a conexão com a central
/// continua funcionando com o iPhone bloqueado.
enum Chaveiro {
    private static func consulta(_ chave: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: "bradou",
         kSecAttrAccount as String: chave]
    }

    static func gravar(_ chave: String, _ valor: String) {
        apagar(chave)
        var q = consulta(chave)
        q[kSecValueData as String] = Data(valor.utf8)
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(q as CFDictionary, nil)
    }

    static func ler(_ chave: String) -> String? {
        var q = consulta(chave)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var saida: AnyObject?
        guard SecItemCopyMatching(q as CFDictionary, &saida) == errSecSuccess, let d = saida as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }

    static func apagar(_ chave: String) {
        SecItemDelete(consulta(chave) as CFDictionary)
    }
}

// MARK: - Validade do app (Apple ID gratuito = 7 dias)

enum Provisionamento {
    /// Data em que a assinatura do app vence (lida do perfil embutido pelo xtool/SideStore).
    static let expiraEm: Date? = {
        guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
              let dados = try? Data(contentsOf: url),
              let texto = String(data: dados, encoding: .isoLatin1),
              let ini = texto.range(of: "<?xml"),
              let fim = texto.range(of: "</plist>"),
              let plist = try? PropertyListSerialization.propertyList(from: Data(texto[ini.lowerBound..<fim.upperBound].utf8), format: nil) as? [String: Any]
        else { return nil }
        return plist["ExpirationDate"] as? Date
    }()
}

// MARK: - Manter o app vivo em 2º plano

/// Sem push (Apple ID gratuito não permite), o app precisa continuar rodando
/// para ouvir a central. Um áudio silencioso em loop impede o iOS de suspendê-lo.
/// (Recurso que a App Store não aceitaria — por isso só no app instalado por fora.)
@MainActor
final class Manter {
    static let shared = Manter()
    private var player: AVAudioPlayer?
    private(set) var ligado = false

    private init() {
        let nc = NotificationCenter.default
        nc.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { n in
            // ligação telefônica, Siri etc.: retoma ao terminar
            let tipo = (n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt).flatMap { AVAudioSession.InterruptionType(rawValue: $0) }
            if tipo == .ended { Task { @MainActor in Manter.shared.retomar() } }
        }
        nc.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: .main) { _ in
            Task { @MainActor in
                Manter.shared.player = nil
                Manter.shared.retomar()
            }
        }
    }

    static func configurarSessao(alarme: Bool) {
        let s = AVAudioSession.sharedInstance()
        // .playback toca mesmo com a chave do silencioso ligada.
        try? s.setCategory(.playback, mode: alarme ? .spokenAudio : .default, options: alarme ? [.duckOthers] : [.mixWithOthers])
        try? s.setActive(true)
    }

    func ligar() {
        ligado = true
        retomar()
    }

    func desligar() {
        ligado = false
        player?.stop()
    }

    func retomar() {
        guard ligado else { return }
        if !Alarme.shared.tocando { Manter.configurarSessao(alarme: false) }
        if player == nil {
            player = try? AVAudioPlayer(data: Manter.silencio())
            player?.numberOfLoops = -1
            player?.volume = 0.01
        }
        if player?.isPlaying != true { player?.play() }
    }

    /// 1 s de silêncio, WAV 8 kHz mono 16 bits.
    private static func silencio() -> Data {
        let amostras = 8000
        var d = Data()
        func u32(_ v: UInt32) { withUnsafeBytes(of: v.littleEndian) { d.append(contentsOf: $0) } }
        func u16(_ v: UInt16) { withUnsafeBytes(of: v.littleEndian) { d.append(contentsOf: $0) } }
        d.append(contentsOf: Array("RIFF".utf8)); u32(UInt32(36 + amostras * 2))
        d.append(contentsOf: Array("WAVEfmt ".utf8)); u32(16); u16(1); u16(1); u32(8000); u32(16000); u16(2); u16(16)
        d.append(contentsOf: Array("data".utf8)); u32(UInt32(amostras * 2))
        d.append(Data(count: amostras * 2))
        return d
    }
}

// MARK: - Notificações locais

final class Notificacoes: NSObject, UNUserNotificationCenterDelegate {
    static let shared = Notificacoes()
    private let centro = UNUserNotificationCenter.current()
    private var ultimas: [String] = []

    func configurar() {
        centro.delegate = self
        // Botão na própria notificação: confirma sem desbloquear o iPhone.
        let aPostos = UNNotificationAction(identifier: "APOSTOS", title: "✅ A POSTOS", options: [])
        let cat = UNNotificationCategory(identifier: "acionamento", actions: [aPostos], intentIdentifiers: [], options: [])
        centro.setNotificationCategories([cat])
    }

    func pedirPermissao() async -> Bool {
        (try? await centro.requestAuthorization(options: [.alert, .sound, .badge])) ?? false
    }

    func autorizado() async -> Bool {
        await centro.notificationSettings().authorizationStatus == .authorized
    }

    /// Notificação do acionamento. É repetida pelo alarme para acender a tela de novo.
    func alarme(_ a: Acionamento) {
        let c = UNMutableNotificationContent()
        c.title = "🚨 ACIONAMENTO — \(a.guarnicaoNome ?? "")"
        c.body = [a.ocorrencia?.natureza, a.ocorrencia?.endereco].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: "\n")
        c.sound = UNNotificationSound(named: UNNotificationSoundName("bipe.wav"))
        c.categoryIdentifier = "acionamento"
        c.threadIdentifier = a.id
        c.userInfo = ["acionamentoId": a.id]
        c.interruptionLevel = .active
        let id = "ac-\(a.id)-\(UUID().uuidString)"
        centro.add(UNNotificationRequest(identifier: id, content: c, trigger: nil))
        centro.removeDeliveredNotifications(withIdentifiers: ultimas)
        ultimas = [id]
    }

    func limparAlarmes() {
        centro.removeDeliveredNotifications(withIdentifiers: ultimas)
        ultimas = []
    }

    /// "Vigia": reagendada a cada contato com a central. Se o app parar
    /// (fechado na lista de apps, sem internet, encerrado pelo iOS), ela dispara.
    func adiarVigia(ativa: Bool) {
        centro.removePendingNotificationRequests(withIdentifiers: ["vigia"])
        guard ativa else { return }
        let c = UNMutableNotificationContent()
        c.title = "⚠️ Bradou sem contato com a central"
        c.body = "Você NÃO vai receber acionamentos. Abra o Bradou e verifique a internet. Não feche o app na lista de apps abertos."
        c.sound = .default
        c.interruptionLevel = .active
        centro.add(UNNotificationRequest(identifier: "vigia", content: c, trigger: UNTimeIntervalNotificationTrigger(timeInterval: 150, repeats: false)))
    }

    func aviso(_ titulo: String, _ corpo: String) {
        let c = UNMutableNotificationContent()
        c.title = titulo
        c.body = corpo
        c.sound = .default
        centro.add(UNNotificationRequest(identifier: UUID().uuidString, content: c, trigger: nil))
    }

    // Toque no botão "A POSTOS" (inclusive na tela bloqueada).
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        let id = response.notification.request.content.userInfo["acionamentoId"] as? String
        if response.actionIdentifier == "APOSTOS", let id {
            Task { @MainActor in
                await Sessao.shared.aPostos(id)
                completionHandler()
            }
        } else {
            completionHandler()
        }
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        // Com o app aberto a tela de alarme já está à vista.
        if notification.request.content.categoryIdentifier == "acionamento" {
            completionHandler([])
        } else {
            completionHandler([.banner, .list, .sound])
        }
    }
}

// MARK: - Lanterna e volume

enum Lanterna {
    static func definir(_ ligada: Bool) {
        guard let d = AVCaptureDevice.default(for: .video), d.hasTorch else { return }
        do {
            try d.lockForConfiguration()
            if ligada { try d.setTorchModeOn(level: AVCaptureDevice.maxAvailableTorchLevel) } else { d.torchMode = .off }
            d.unlockForConfiguration()
        } catch {}
    }
}

/// Põe o volume do iPhone no máximo durante o alarme (controle de volume oculto).
@MainActor
enum VolumeSistema {
    static let controle: MPVolumeView = {
        let v = MPVolumeView(frame: CGRect(x: -2000, y: -2000, width: 10, height: 10))
        v.alpha = 0.01
        v.isUserInteractionEnabled = false
        return v
    }()

    static func maximo() {
        guard let slider = controle.subviews.compactMap({ $0 as? UISlider }).first else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) {
            slider.setValue(1.0, animated: false)
            slider.sendActions(for: .valueChanged)
        }
    }
}

/// Coloca o controle de volume na hierarquia de telas (sem isso ele não funciona).
struct VolumeOculto: UIViewRepresentable {
    func makeUIView(context: Context) -> UIView {
        let v = UIView(frame: .zero)
        v.isUserInteractionEnabled = false
        v.addSubview(VolumeSistema.controle)
        return v
    }

    func updateUIView(_ uiView: UIView, context: Context) {}
}
