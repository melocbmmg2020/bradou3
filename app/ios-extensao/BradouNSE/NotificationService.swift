import UserNotifications

/// Extensão de notificação do Bradou.
///
/// Quando chega um ACIONAMENTO com "audio" (URL do áudio falado gerado pelo
/// servidor: bipes + voz lendo natureza/endereço/mensagem, até 30 s), baixa o
/// arquivo para Library/Sounds do App Group e o usa como SOM da notificação.
/// Assim o iPhone bloqueado "fala" o acionamento. Com Critical Alerts
/// autorizado pela Apple, toca mesmo no silencioso e no modo Foco.
class NotificationService: UNNotificationServiceExtension {
  private var entregar: ((UNNotificationContent) -> Void)?
  private var conteudo: UNMutableNotificationContent?
  private var entregue = false

  override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
    entregar = contentHandler
    guard let c = request.content.mutableCopy() as? UNMutableNotificationContent else {
      contentHandler(request.content)
      return
    }
    conteudo = c
    // O Expo coloca os dados do push em "body".
    let info = request.content.userInfo
    let dados = (info["body"] as? [String: Any]) ?? (info as? [String: Any]) ?? [:]
    let critico = (dados["critico"] as? Bool) ?? ((dados["critico"] as? NSNumber)?.boolValue ?? false)

    guard dados["tipo"] as? String == "ACIONAMENTO",
          let endereco = dados["audio"] as? String, let url = URL(string: endereco),
          let id = dados["acionamentoId"] as? String else {
      finalizar()
      return
    }

    let nome = "bradou-\(id.prefix(36)).wav"
    if let pasta = pastaSons(), FileManager.default.fileExists(atPath: pasta.appendingPathComponent(nome).path) {
      usarSom(nome, critico: critico) // reenvio do alarme: áudio já baixado
      finalizar()
      return
    }

    let tarefa = URLSession.shared.downloadTask(with: url) { [weak self] tmp, resposta, _ in
      guard let self = self else { return }
      if let tmp = tmp, (resposta as? HTTPURLResponse)?.statusCode == 200, self.instalar(tmp, nome: nome) {
        self.usarSom(nome, critico: critico)
      }
      self.finalizar()
    }
    tarefa.resume()
  }

  override func serviceExtensionTimeWillExpire() {
    finalizar() // sem tempo para baixar: segue com o som padrão do alarme
  }

  private func usarSom(_ nome: String, critico: Bool) {
    let n = UNNotificationSoundName(rawValue: nome)
    conteudo?.sound = critico ? UNNotificationSound.criticalSoundNamed(n, withAudioVolume: 1.0) : UNNotificationSound(named: n)
  }

  private func finalizar() {
    guard !entregue, let entregar = entregar, let c = conteudo else { return }
    entregue = true
    entregar(c)
  }

  private func pastaSons() -> URL? {
    guard let grupo = Bundle.main.object(forInfoDictionaryKey: "BradouAppGroup") as? String,
          let raiz = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: grupo) else { return nil }
    return raiz.appendingPathComponent("Library/Sounds", isDirectory: true)
  }

  private func instalar(_ tmp: URL, nome: String) -> Bool {
    guard let pasta = pastaSons() else { return false }
    let fm = FileManager.default
    do {
      try fm.createDirectory(at: pasta, withIntermediateDirectories: true)
      // apaga áudios de acionamentos antigos (mais de 1 dia)
      if let antigos = try? fm.contentsOfDirectory(at: pasta, includingPropertiesForKeys: [.contentModificationDateKey]) {
        for a in antigos where a.lastPathComponent.hasPrefix("bradou-") {
          let data = (try? a.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate ?? Date()
          if Date().timeIntervalSince(data) > 86_400 { try? fm.removeItem(at: a) }
        }
      }
      let destino = pasta.appendingPathComponent(nome)
      try? fm.removeItem(at: destino)
      try fm.moveItem(at: tmp, to: destino)
      return true
    } catch {
      return false
    }
  }
}
