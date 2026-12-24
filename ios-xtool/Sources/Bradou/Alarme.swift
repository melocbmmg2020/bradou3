import AudioToolbox
import AVFoundation
import SwiftUI

/// Alarme do acionamento: 2 bipes + natureza falada, em loop, até "A POSTOS"
/// (ou 10 min). Funciona com o iPhone bloqueado e no silencioso porque o app
/// continua rodando (ver `Manter`) e o áudio usa a categoria .playback.
@MainActor
final class Alarme: NSObject, ObservableObject, AVSpeechSynthesizerDelegate {
    static let shared = Alarme()

    @Published var ativo: Acionamento?
    var tocando: Bool { ativo != nil }

    private var tarefa: Task<Void, Never>?
    private let voz = AVSpeechSynthesizer()
    private var bipe: AVAudioPlayer?
    private var fimFala: CheckedContinuation<Void, Never>?

    override private init() {
        super.init()
        voz.delegate = self
    }

    func iniciar(_ a: Acionamento) {
        if ativo?.id == a.id { ativo = a; return } // só atualiza a lista de quem está a postos
        parar(restaurar: false)
        ativo = a
        Manter.configurarSessao(alarme: true)
        VolumeSistema.maximo()
        let texto = a.textoFalado
        tarefa = Task { [weak self] in await self?.laco(a, texto: texto) }
    }

    /// Atualiza dados (a postos n/total) sem reiniciar o som.
    func atualizar(_ a: Acionamento) {
        if ativo?.id == a.id { ativo = a }
    }

    func parar(restaurar: Bool = true) {
        tarefa?.cancel()
        tarefa = nil
        voz.stopSpeaking(at: .immediate)
        bipe?.stop()
        fimFala?.resume()
        fimFala = nil
        ativo = nil
        Lanterna.definir(false)
        Notificacoes.shared.limparAlarmes()
        if restaurar {
            Manter.configurarSessao(alarme: false)
            Manter.shared.retomar()
        }
    }

    private func laco(_ a: Acionamento, texto: String) async {
        let inicio = Date()
        var volta = 0
        while !Task.isCancelled && Date().timeIntervalSince(inicio) < 600 {
            // a cada 3 voltas (~30 s) uma nova notificação acende a tela bloqueada
            if volta % 3 == 0, let atual = ativo { Notificacoes.shared.alarme(atual) }
            if volta % 4 == 0 { VolumeSistema.maximo() }
            await tocarBipe()
            if Task.isCancelled { break }
            await tocarBipe()
            if Task.isCancelled { break }
            AudioServicesPlaySystemSound(kSystemSoundID_Vibrate)
            await falar(texto)
            try? await Task.sleep(nanoseconds: 700_000_000)
            volta += 1
        }
        if !Task.isCancelled { parar() } // 10 min sem resposta: para (o servidor alerta a central)
    }

    private func tocarBipe() async {
        guard let url = Bundle.main.url(forResource: "bipe", withExtension: "wav") else {
            AudioServicesPlaySystemSound(1005)
            try? await Task.sleep(nanoseconds: 1_000_000_000)
            return
        }
        bipe = try? AVAudioPlayer(contentsOf: url)
        bipe?.volume = 1
        bipe?.play()
        let dur = max(bipe?.duration ?? 1, 0.3)
        try? await Task.sleep(nanoseconds: UInt64((dur + 0.15) * 1_000_000_000))
    }

    private func falar(_ texto: String) async {
        let u = AVSpeechUtterance(string: texto)
        u.voice = AVSpeechSynthesisVoice(language: "pt-BR")
        u.rate = 0.48
        u.volume = 1
        u.preUtteranceDelay = 0.1
        await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
            fimFala = c
            voz.speak(u)
        }
    }

    private func terminouFala() {
        fimFala?.resume()
        fimFala = nil
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        Task { @MainActor in self.terminouFala() }
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        Task { @MainActor in self.terminouFala() }
    }
}
