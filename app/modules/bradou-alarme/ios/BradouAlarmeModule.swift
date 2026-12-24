import ExpoModulesCore
import UIKit
#if BRADOU_ALARMKIT && canImport(AlarmKit)
import AlarmKit
import SwiftUI
#endif

/// No iOS o alarme com o app aberto é feito em JS (voz, bip, lanterna).
/// Com o celular bloqueado: som falado da notificação (extensão BradouNSE)
/// e, experimentalmente, o AlarmKit do iOS 26.
public class BradouAlarmeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("BradouAlarme")

    Function("configurar") { (_: String, _: String?) in }
    Function("iniciar") { (_: String) -> Bool in false }
    Function("parar") { () in
      #if BRADOU_ALARMKIT && canImport(AlarmKit)
      if #available(iOS 26.0, *) { BradouAlarmKit.pararTodos() }
      #endif
    }
    Function("tocando") { () -> String? in nil }
    Function("marcarAPostos") { (_: String) in }
    Function("podeTelaCheia") { () -> Bool in true }
    Function("abrirConfigTelaCheia") { () in
      DispatchQueue.main.async {
        if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
      }
    }
    Function("temAcessoNaoPerturbe") { () -> Bool in true }
    Function("abrirConfigNaoPerturbe") { () in }

    Function("alarmKitDisponivel") { () -> Bool in
      #if BRADOU_ALARMKIT && canImport(AlarmKit)
      if #available(iOS 26.0, *) { return true }
      #endif
      return false
    }

    AsyncFunction("alarmKitAutorizar") { () async -> Bool in
      #if BRADOU_ALARMKIT && canImport(AlarmKit)
      if #available(iOS 26.0, *) { return await BradouAlarmKit.autorizar() }
      #endif
      return false
    }

    AsyncFunction("alarmKitDisparar") { (titulo: String) async -> Bool in
      #if BRADOU_ALARMKIT && canImport(AlarmKit)
      if #available(iOS 26.0, *) { return await BradouAlarmKit.disparar(titulo: titulo) }
      #endif
      return false
    }
  }
}

#if BRADOU_ALARMKIT && canImport(AlarmKit)
@available(iOS 26.0, *)
struct BradouMetadados: AlarmMetadata {}

/// EXPERIMENTAL: agenda um alarme do sistema para daqui a 1 s. Ele aparece em
/// tela cheia na tela bloqueada e toca mesmo no silencioso/Foco.
/// Não sabemos se o iOS permite agendar a partir do push em 2º plano — testar.
@available(iOS 26.0, *)
enum BradouAlarmKit {
  static var ids: [UUID] = []

  static func autorizar() async -> Bool {
    do {
      let estado = try await AlarmManager.shared.requestAuthorization()
      return estado == .authorized
    } catch { return false }
  }

  static func disparar(titulo: String) async -> Bool {
    let parar = AlarmButton(text: "A POSTOS", textColor: .white, systemImageName: "checkmark.circle.fill")
    let alerta = AlarmPresentation.Alert(title: LocalizedStringResource(stringLiteral: titulo), stopButton: parar)
    let atributos = AlarmAttributes<BradouMetadados>(presentation: AlarmPresentation(alert: alerta), tintColor: .orange)
    let config = AlarmManager.AlarmConfiguration<BradouMetadados>(
      schedule: .fixed(Date().addingTimeInterval(1)),
      attributes: atributos,
      sound: .named("alarme.wav")
    )
    do {
      let id = UUID()
      _ = try await AlarmManager.shared.schedule(id: id, configuration: config)
      ids.append(id)
      return true
    } catch { return false }
  }

  static func pararTodos() {
    for id in ids { try? AlarmManager.shared.stop(id: id) }
    ids.removeAll()
  }
}
#endif
