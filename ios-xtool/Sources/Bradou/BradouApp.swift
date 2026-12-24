import SwiftUI
import UIKit

/// Bradou — app da guarnição para iPhone (5º BBM / CBMMG).
///
/// Instalado sem App Store, com Apple ID gratuito (xtool ou SideStore).
/// Sem push: o app se mantém rodando e ligado à central (espera longa),
/// toca o alarme com voz mesmo bloqueado/no silencioso. Sem rastreamento.
@main
struct BradouApp: App {
    @UIApplicationDelegateAdaptor(Delegado.self) private var delegado
    @StateObject private var sessao = Sessao.shared
    @StateObject private var alarme = Alarme.shared
    @Environment(\.scenePhase) private var fase

    var body: some Scene {
        WindowGroup {
            Raiz()
                .environmentObject(sessao)
                .environmentObject(alarme)
        }
        .onChange(of: fase) { _, nova in
            if nova == .active { sessao.iniciar() }
        }
    }
}

final class Delegado: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        Notificacoes.shared.configurar()
        Task { @MainActor in Sessao.shared.iniciar() }
        return true
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Fechado na lista de apps: avisa na hora (a "vigia" também dispararia).
        if UserDefaults.standard.bool(forKey: "escalado") {
            Notificacoes.shared.aviso("⛔ Bradou FECHADO", "Você não vai receber acionamentos. Toque aqui para abrir de novo.")
        }
    }
}
