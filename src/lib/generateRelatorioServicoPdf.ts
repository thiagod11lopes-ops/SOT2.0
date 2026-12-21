import autoTable from "jspdf-autotable";
import { jsPDF } from "jspdf";
import type { RelatorioServicoDados } from "./relatorioServico";

type JsPDFWithAutoTable = jsPDF & { lastAutoTable?: { finalY: number } };

const MARGIN = 12;

function sanitizeFilePart(s: string): string {
  return s.replace(/\//g, "-").replace(/[^\w-]+/g, "_");
}

export function relatorioServicoPdfFilename(dados: RelatorioServicoDados): string {
  return `relatorio-de-servico_${sanitizeFilePart(dados.inicioPtBr)}_a_${sanitizeFilePart(dados.fimPtBr)}.pdf`;
}

/** Monta o PDF (A4 retrato) do Relatório de Serviço. */
export function buildRelatorioServicoPdf(dados: RelatorioServicoDados): { doc: jsPDF; filename: string } {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const usableW = pageW - 2 * MARGIN;

  let y = MARGIN;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(15);
  doc.text("Relatório de Serviço", pageW / 2, y + 4, { align: "center" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.text(`Período: ${dados.inicioPtBr} a ${dados.fimPtBr}`, pageW / 2, y + 10, { align: "center" });
  doc.setFontSize(8);
  doc.setTextColor(100, 100, 100);
  doc.text(`Gerado em ${dados.geradoEmPtBr}`, pageW / 2, y + 14.5, { align: "center" });
  doc.setTextColor(0, 0, 0);
  y += 20;

  const ensureSpace = (needMm: number) => {
    if (y + needMm > pageH - MARGIN) {
      doc.addPage();
      y = MARGIN;
    }
  };

  const sectionTitle = (title: string, subtitle?: string) => {
    ensureSpace(16);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.text(title, MARGIN, y + 4);
    y += 6;
    if (subtitle) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(100, 100, 100);
      doc.text(subtitle, MARGIN, y + 3);
      doc.setTextColor(0, 0, 0);
      y += 5;
    }
  };

  const emptyNote = (text: string) => {
    ensureSpace(8);
    doc.setFont("helvetica", "italic");
    doc.setFontSize(8.5);
    doc.setTextColor(90, 90, 90);
    doc.text(text, MARGIN, y + 3);
    doc.setTextColor(0, 0, 0);
    y += 8;
  };

  const table = (head: string[], body: string[][], columnWidths?: number[]) => {
    autoTable(doc, {
      startY: y,
      head: [head],
      body,
      margin: { left: MARGIN, right: MARGIN, top: MARGIN, bottom: MARGIN },
      styles: { fontSize: 7.5, cellPadding: 1.4, overflow: "linebreak", valign: "top" },
      headStyles: { fillColor: [230, 230, 235], textColor: [20, 20, 20], fontStyle: "bold" },
      tableWidth: usableW,
      ...(columnWidths
        ? {
            columnStyles: Object.fromEntries(columnWidths.map((w, i) => [i, { cellWidth: w }])),
          }
        : {}),
    });
    y = ((doc as JsPDFWithAutoTable).lastAutoTable?.finalY ?? y + 10) + 6;
  };

  const t = dados.totais;

  sectionTitle("Resumo do período");
  table(
    ["Indicador", "Quantidade"],
    [
      ["Passagens de serviço registadas", String(t.passagensRegistadas)],
      ["Passagens com alterações / ocorrência", String(t.alteracoes)],
      ["Ocorrências registadas (saídas e avulsas)", String(t.ocorrencias)],
      ["Serviço não passado (motoristas «S» sem passagem)", String(t.naoPassou)],
      ["Serviço não recebido (motoristas «S» sem recebimento)", String(t.naoRecebeu)],
      ["Recebido com ressalva (serviço não passado)", String(t.recebeuComRessalva)],
      ["Vistorias não realizadas (motorista/dia)", String(t.vistoriasPendentes)],
      ["Viaturas sem vistoria (total)", String(t.viaturasSemVistoria)],
    ],
    [usableW - 30, 30],
  );

  sectionTitle("Resumo por motorista", "Quantidade de faltas no período.");
  if (dados.resumoPorMotorista.length === 0) {
    emptyNote("Nenhuma falta registada no período.");
  } else {
    table(
      ["Motorista", "Não passou", "Não recebeu", "Recebeu c/ ressalva", "Dias sem vistoria", "Viaturas sem vistoria"],
      dados.resumoPorMotorista.map((r) => [
        r.motorista,
        String(r.naoPassou),
        String(r.naoRecebeu),
        String(r.recebeuComRessalva),
        String(r.diasSemVistoria),
        String(r.viaturasSemVistoria),
      ]),
    );
  }

  sectionTitle(
    "Passagens de serviço com alterações",
    "Passagens registadas como «Com ocorrência» (a partir de 01/12/2026).",
  );
  if (dados.alteracoes.length === 0) {
    emptyNote("Nenhuma passagem com alterações no período.");
  } else {
    table(
      ["De → Para", "Motorista", "Texto"],
      dados.alteracoes.map((a) => [`${a.dataDe} → ${a.dataPara}`, a.motorista, a.texto]),
      [30, 40, usableW - 70],
    );
  }

  sectionTitle("Ocorrências do período", "Ocorrências das saídas e ocorrências avulsas.");
  if (dados.ocorrencias.length === 0) {
    emptyNote("Nenhuma ocorrência no período.");
  } else {
    table(
      ["Data", "Origem", "Tipo", "Viatura", "Motorista", "Ocorrência"],
      dados.ocorrencias.map((o) => [o.data, o.origem, o.tipo, o.viatura, o.motorista, o.texto]),
      [18, 15, 22, 22, 32, usableW - 109],
    );
  }

  sectionTitle(
    "Passagem de serviço não realizada",
    "Dia a dia. Dias ainda em andamento (hoje) não entram.",
  );
  if (dados.faltasPassagem.length === 0) {
    emptyNote("Nenhuma falta de passagem ou recebimento no período.");
  } else {
    table(
      ["De → Para", "Motorista", "Situação"],
      dados.faltasPassagem.map((f) => [
        `${f.dataDe} → ${f.dataPara}`,
        f.motorista,
        f.tipo === "passar" ? "Não passou o serviço" : "Não recebeu o serviço",
      ]),
      [30, 80, usableW - 110],
    );
  }

  if (dados.recebidosComRessalva.length > 0) {
    sectionTitle(
      "Recebido com ressalva",
      "Motoristas que receberam o serviço sem que ele tivesse sido passado.",
    );
    table(
      ["De → Para", "Motorista"],
      dados.recebidosComRessalva.map((r) => [`${r.dataDe} → ${r.dataPara}`, r.motorista]),
      [30, usableW - 30],
    );
  }

  sectionTitle(
    "Vistorias não realizadas",
    "Motoristas com «S» no dia que deixaram de vistoriar uma ou mais viaturas vinculadas a eles.",
  );
  if (dados.faltasVistoria.length === 0) {
    emptyNote("Nenhuma vistoria pendente no período.");
  } else {
    table(
      ["Data", "Motorista", "Viaturas sem vistoria"],
      dados.faltasVistoria.map((f) => [f.data, f.motorista, f.placas.join(", ")]),
      [22, 70, usableW - 92],
    );
  }

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(120, 120, 120);
    doc.text(`Página ${i} de ${pages}`, pageW - MARGIN, pageH - 6, { align: "right" });
    doc.setTextColor(0, 0, 0);
  }

  return { doc, filename: relatorioServicoPdfFilename(dados) };
}

export function downloadRelatorioServicoPdf(dados: RelatorioServicoDados): void {
  const { doc, filename } = buildRelatorioServicoPdf(dados);
  doc.save(filename);
}
