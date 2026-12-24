"""Gera PDFs de planejamento de exemplo (usados nos testes do leitor)."""
import sys
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

destino = sys.argv[1] if len(sys.argv) > 1 else "test/fixtures"

# 1) Formato em blocos / lista
c = canvas.Canvas(f"{destino}/planejamento-lista.pdf", pagesize=A4)
y = 800
for linha in [
    "CORPO DE BOMBEIROS MILITAR - 5º BBM",
    "PLANEJAMENTO DIÁRIO - 24/12/2026 - TURNO 07:00 às 07:00",
    "ABT-01  Auto Bomba Tanque",
    "  3º Sgt BM 123.456-7 SILVA",
    "  Cb BM 234.567-8 SOUZA",
    "UR-02: Sd BM PEREIRA (345.678-9), Cb BM 999.888-7 NOVATO",
    "ASE-03",
    "  1º Ten BM João Carlos Andrade",
    "AT-07  Sd BM COSTA",
    "FOLGA",
    "  Sd BM 456.789-0 LIMA",
]:
    c.drawString(50, y, linha)
    y -= 22
c.save()

# 2) Formato tabela (viaturas nas colunas)
c = canvas.Canvas(f"{destino}/planejamento-tabela.pdf", pagesize=A4)
c.drawString(50, 800, "ESCALA DE SERVIÇO - 5º BBM - 24/12/2026")
colunas = {"ABT-01": 60, "UR-02": 230, "ASE-03": 400}
for nome, x in colunas.items():
    c.drawString(x, 760, nome)
linhas = [
    ["3º Sgt SILVA", "Sd PEREIRA", "Ten ANDRADE"],
    ["Cb 234567-8", "", ""],
    ["Sd COSTA", "", ""],
]
y = 735
for l in linhas:
    for (nome, x), txt in zip(colunas.items(), l):
        if txt:
            c.drawString(x, y, txt)
    y -= 20
c.drawString(50, 640, "AFASTADOS: Sd LIMA (férias)")
c.save()
print("ok")

# 3) Modelo do planejamento do 5º BBM (nomes fictícios): colunas por quartel,
#    viaturas empilhadas no cabeçalho, viatura no meio da coluna, 2 períodos e rodapé.
from reportlab.lib.pagesizes import landscape
c = canvas.Canvas(f"{destino}/planejamento-5bbm.pdf", pagesize=landscape(A4))
colx = [52, 167, 294, 471, 575]          # início das células
centro = [107, 230, 382, 523, 660]       # cabeçalhos centralizados
def periodo(topo, titulo, quarteis, cabec, linhas, meio):
    c.setFont("Helvetica-Bold", 9)
    c.drawCentredString(400, topo, titulo)
    for x, q in zip([170, 380, 520, 655], quarteis):
        c.drawCentredString(x, topo - 15, q)
    for i, vts in enumerate(cabec):
        for k, v in enumerate(vts):
            c.drawCentredString(centro[i], topo - 29 - 10 * k, v)
    c.setFont("Helvetica", 9)
    y = topo - 62
    for row in linhas:
        for i, txt in enumerate(row):
            if txt:
                if txt == meio:
                    c.setFont("Helvetica-Bold", 9); c.drawCentredString(centro[i], y, txt); c.setFont("Helvetica", 9)
                else:
                    c.drawString(colx[i], y, txt)
        y -= 14
    return y
c.setFont("Helvetica-Bold", 11)
c.drawCentredString(400, 545, "Escala de serviço da 1º ala dia 24/12/2026")
cab1 = [["ABT 1111 (B) - 02"], ["ABTS 2222 (D)- 03"], ["UR 3333 (B) C-01", "ASL 4444 (B) -03", "Sentinela-01"], ["ABTS 5555 (D) - 03", "Sentinela-01"], ["ASL 6666 (B)-3", "Sentinela-01"]]
lin1 = [["2º TEN ALFA D", "2º SGT BRAVO", "2° SGT CHARLIE D", "2º SGT DELTA", "3º SGT ECHO D"],
        ["SD FOXTROT D", "CB GOLF", "3º SGT HOTEL B", "SD INDIA", "SD JULIETT B"],
        ["", "SD KILO B (SAO)", "CB LIMAO D", "", "SD MIGUEL CASTRO SAO"],
        ["ASL 7777 (B) -03", "CB NOVEMBER", "", "", ""],
        ["CB OSCAR", "", "", "", ""]]
y = periodo(530, "PLANEJAMENTO ATE ÁS 20H, 07 VTRS 16 BMs", ["SEDE - 06", "INDUSTRIAL - 3", "OESTE - 02", "SÃO JORGE - 02"], cab1, lin1, "ASL 7777 (B) -03")
c.setFont("Helvetica-Bold", 9)
c.drawString(98, y - 4, "CORINGA DAS 08H ÀS 20H: SD KILO"); c.drawString(536, y - 4, "CORINGA DAS 20H ÀS 08H: SD PAPA")
c.setFont("Helvetica", 9)
c.drawString(52, y - 18, "AUXILIAR CBU: 1º Sgt QUEBEC")
c.drawString(52, y - 32, "→ Férias: Sgt Romeu, Sgt Sierra")
c.drawString(52, y - 46, "Permuta: Sgt Delta x Sgt Tango, Sd India x Sd Uniforme,")
c.drawString(294, y - 60, "CH ate às 20h: Sd Papa")
cab2 = [["ABT 1111 (B) - 02"], ["ABTS 2222 (D)- 03"], ["UR 8888 (B) C-01", "ASL 4444 (B) -03", "Sentinela-01"], ["ABTS 5555 (D) - 03", "Sentinela-01"], ["ASL 6666 (B)-3", "Sentinela-01"]]
lin2 = [["2º TEN ALFA D", "2º SGT BRAVO", "2° SGT CHARLIE D", "2º SGT DELTA", "3º SGT ECHO D"],
        ["SD FOXTROT D", "CB GOLF", "3º SGT HOTEL B", "SD INDIA", "SD JULIETT B"],
        ["", "SD KILO B (SAO)", "CB LIMAO D", "", "SD MIGUEL CASTRO SAO"],
        ["ASL 7777(B) -03", "CB NOVEMBER", "", "", ""],
        ["CB OSCAR", "", "", "", ""],
        ["SD PAPA", "", "", "", ""]]
y = periodo(y - 80, "DAS 20H AS 08H - 17 BM's - VTRs 07", ["SEDE - 07", "INDUSTRIAL - 03", "OESTE - 02", "SÃO JORGE - 02"], cab2, lin2, "ASL 7777(B) -03")
c.drawString(83, y - 4, "AUXILIAR CBU")
c.drawString(52, y - 18, "1º Sgt QUEBEC")
c.save()
print("ok planejamento-5bbm.pdf")
