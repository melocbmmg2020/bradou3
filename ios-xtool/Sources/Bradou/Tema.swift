import SwiftUI

/// Identidade visual CBMMG (Manual de Identidade Visual, 2022) + cores de status.
enum Cor {
    static let laranja1 = Color(hex: 0xF47920)
    static let laranja2 = Color(hex: 0xF7941E)
    static let offWhite = Color(hex: 0xF1E9E2)
    static let cinza1 = Color(hex: 0x434A4F)
    static let cinza2 = Color(hex: 0x606A70)
    static let vermelho = Color(hex: 0xD7141A)
    static let azul = Color(hex: 0x1E4FA0)
    static let verde = Color(hex: 0x2E7D32)
    static let amarelo = Color(hex: 0xF2B705)

    static func status(_ s: String?) -> Color {
        switch s {
        case "ACIONADA": return vermelho
        case "A_POSTOS": return verde
        default: return cinza2
        }
    }
}

extension Color {
    init(hex: UInt32) {
        self.init(red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
    }
}

let unidade = "5º BBM"

/// Cabeçalho com o distintivo e o "vértice" laranja.
struct Cabecalho: View {
    var subtitulo: String = "CBMMG · \(unidade)"
    var body: some View {
        HStack(spacing: 12) {
            if let img = UIImage(named: "cbmmg.png") ?? Bundle.main.path(forResource: "cbmmg", ofType: "png").flatMap(UIImage.init(contentsOfFile:)) {
                Image(uiImage: img).resizable().frame(width: 44, height: 44)
            }
            VStack(alignment: .leading, spacing: 0) {
                Text("BRADOU").font(.system(size: 26, weight: .black)).foregroundStyle(.white)
                Text(subtitulo).font(.system(size: 11, weight: .bold)).foregroundStyle(.white.opacity(0.8))
            }
            Spacer()
            Vertice().fill(Cor.laranja1).frame(width: 34, height: 52)
        }
        .padding(.horizontal, 14).padding(.vertical, 10)
        .background(Cor.cinza1)
        .overlay(alignment: .bottom) { Rectangle().fill(Cor.laranja1).frame(height: 4) }
    }
}

/// Seta/vértice da identidade ("movimento e dinamismo").
struct Vertice: Shape {
    func path(in r: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: r.minX, y: r.minY))
        p.addLine(to: CGPoint(x: r.maxX * 0.45, y: r.minY))
        p.addLine(to: CGPoint(x: r.maxX, y: r.midY))
        p.addLine(to: CGPoint(x: r.maxX * 0.45, y: r.maxY))
        p.addLine(to: CGPoint(x: r.minX, y: r.maxY))
        p.addLine(to: CGPoint(x: r.maxX * 0.55, y: r.midY))
        p.closeSubpath()
        return p
    }
}
