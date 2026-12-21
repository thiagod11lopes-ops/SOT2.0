import autoTable from "jspdf-autotable";
import { jsPDF } from "jspdf";
import { fetchRubricaThiagoAsDataUrl } from "./rubricaAssinanteThiago";
import {
  resolveDeparturesAssinanteDisplay,
  type DeparturesAssinanteTextLine,
} from "./departuresAssinanteDisplay";
import { isRubricaImageDataUrl } from "./rubricaDrawing";
import { addRubricaPngToPdf, prepareRubricaDataUrlForPdf, prepareRubricaDataUrlMapForPdf } from "./rubricaPdfEmbed";
import {
  groupDeparturesForListDisplay,
  listRowFromRecord,
  type DepartureRecord,
  type DepartureType,
} from "../types/departure";
import type { PdfOccurrenceEntry } from "../types/pdfOccurrence";
import {
  isPassagemServicoTexto,
  passagemServicoCorpoTexto,
  stripBlocoObservacoesServico,
} from "./passagemServico";
import { normalizeLegacyDateToPtBr, ptBrToIsoDate } from "./dateFormat";
import { normalizeDriverKey } from "./vistoriaInspectionShared";

export interface DeparturesPdfSignatures {
  /** Nome do assinante (Divisão de Transporte). */
  assinanteDivisao: string | null;
  /** Rubrica PNG opcional do assinante (data URL); senão usa a do Thiago se aplicável. */
  assinanteRubricaDataUrl?: string | null;
}

/**
 * Tabelas Passam/Recebem + textos/rubricas de passagem de serviço no PDF Ambulância
 * só a partir desta data (inclusive). Até 30/11/2026 não aparecem.
 */
export const PASSAGEM_MOTORISTAS_PDF_DESDE_ISO = "2026-12-01";

/** True só quando a data do PDF (dia «De») é ≥ 01/12/2026. Datas inválidas = não incluir. */
export function incluirTabelasPassagemMotoristasNoPdf(filterDatePtBr: string): boolean {
  const iso = ptBrToIsoDate(normalizeLegacyDateToPtBr(filterDatePtBr.trim()));
  if (!iso) return false;
  return iso >= PASSAGEM_MOTORISTAS_PDF_DESDE_ISO;
}

type JsPDFWithAutoTable = jsPDF & { lastAutoTable?: { finalY: number } };

/** Soma das larguras das colunas da tabela (mm) — usada para centrar a tabela na página. */
const TABLE_TOTAL_WIDTH_MM =
  26 + 28 + 16 + 42 + 22 + 18 + 18 + 16 + 28 + 30;

/** Rubricas PNG no PDF: 1 = tamanho pleno (o dobro do anterior 0,5). */
const PDF_RUBRICA_IMAGE_SCALE = 1;
/** Fração da área útil da célula «Rubrica» ocupada pelo desenho. */
const PDF_RUBRICA_TABLE_FILL = 0.85;
/** Altura mínima (mm) das linhas com rubrica desenhada na tabela — compacta. */
const PDF_RUBRICA_CELL_MIN_HEIGHT_MM = 11;
const PDF_OCC_RUBRICA_CELL_MIN_HEIGHT_MM = 10;

/** No PDF, rubrica de saída cancelada (texto) — antecede o nome; evita duplicar se já existir no registo. */
const PDF_RUBRICA_CANCEL_PREFIX = "Cancelado por: ";

function rubricaJaTemPrefixoCancelado(text: string): boolean {
  return /^\s*cancelado\s+por\s*:/i.test(text.trim());
}

/** Conteúdo textual da coluna Rubrica na tabela do PDF (não inclui desenho; imagem usa célula vazia + didDrawCell). */
function rubricaColunaPdf(r: DepartureRecord): string {
  const raw = (r.rubrica ?? "").trim();
  if (raw.length === 0) return "—";
  if (isRubricaImageDataUrl(raw)) return " ";
  let t = raw;
  if (r.cancelada === true && !rubricaJaTemPrefixoCancelado(t)) {
    t = PDF_RUBRICA_CANCEL_PREFIX + t;
  }
  return t;
}

/** Margem extra de cada lado da linha relativamente à largura máxima do nome (mm). */
const SIGNATURE_LINE_PAD_MM = 2.8;

/** Espaço entre o fim do conteúdo e o topo do bloco de assinatura central (mm). */
const PDF_SIGNATURE_AFTER_TABLE_GAP_MM = 20;
/** Espaço extra após o bloco de passagem/tabelas antes da assinatura central (mm). */
const PDF_SIGNATURE_AFTER_PASSAGEM_GAP_MM = 14;
/** Altura do bloco título + data no topo de cada folha (mm). */
const PAGE_HEADER_BLOCK_MM = 16;
const PDF_SIGNATURE_PLACEHOLDER_HEIGHT_MM = 8;
/** Altura base das tabelas passa/recebe (passagem de serviço) — compacta. */
const PDF_PASSAGEM_TABELAS_BASE_MM = 14;
const PDF_PASSAGEM_TABELAS_ROW_MM = 6.2;
/** Linha com rubrica PNG na tabela Passam/Recebem — compacta. */
const PDF_PASSAGEM_TABELAS_ROW_COM_RUBRICA_MM = 9.5;
const PDF_PASSAGEM_TABELA_RUBRICA_W_MM = 22;
const PDF_PASSAGEM_TABELA_RUBRICA_H_MM = 7.5;

/** Estima a altura vertical (mm) do bloco de assinatura — alinhado a `drawSignatureBlock`. */
function estimateSignatureBlockHeightMm(
  doc: jsPDF,
  blockWidth: number,
  textLines: DeparturesAssinanteTextLine[],
  rubricaPngDataUrl: string | null,
): number {
  const innerPad = 2;
  const maxTextW = Math.max(16, blockWidth - innerPad * 2);
  let textHeight = 0;
  for (const entry of textLines) {
    const chunks = doc.splitTextToSize(entry.text.trim(), maxTextW) as string[];
    for (let i = 0; i < chunks.length; i++) {
      textHeight += entry.muted ? 4.2 : 4.8;
    }
  }
  let h = 4 + 6 + textHeight + 5;
  if (rubricaPngDataUrl) {
    h += 10 * PDF_RUBRICA_IMAGE_SCALE + 2;
  }
  return h;
}

function drawDeparturesPageHeader(
  doc: jsPDF,
  centerX: number,
  margin: number,
  listTitle: string,
  dateLabel: string,
): void {
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.setTextColor(0, 0, 0);
  doc.text(listTitle, centerX, margin, { align: "center" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.text(`Data: ${dateLabel}`, centerX, margin + 7, { align: "center" });
}

function drawSignatureOrPlaceholder(
  doc: jsPDF,
  topY: number,
  margin: number,
  usableW: number,
  blockLeft: number,
  signGroupW: number,
  assinanteDisplay: ReturnType<typeof resolveDeparturesAssinanteDisplay> | null,
  rubricaAssinanteDataUrl: string | null,
  hasAny: boolean,
): void {
  if (hasAny && assinanteDisplay) {
    drawSignatureBlock(
      doc,
      blockLeft,
      topY,
      signGroupW,
      assinanteDisplay.lines,
      rubricaAssinanteDataUrl,
    );
    return;
  }
  doc.setFont("helvetica", "italic");
  doc.setFontSize(9);
  doc.setTextColor(120, 120, 120);
  doc.text(
    "(Nenhuma assinatura confirmada no painel Assinar.)",
    margin + usableW / 2,
    topY + 4,
    { align: "center" },
  );
  doc.setTextColor(0, 0, 0);
}

/** Assinatura logo abaixo da tabela em cada folha (última folha pode incluir ocorrências avulsas antes). */
function stampSignaturesNearContent(
  doc: jsPDF,
  tableBottomByPage: Map<number, number>,
  lastPage: number,
  lastPageSigTopY: number,
  margin: number,
  usableW: number,
  blockLeft: number,
  signGroupW: number,
  assinanteDisplay: ReturnType<typeof resolveDeparturesAssinanteDisplay> | null,
  rubricaAssinanteDataUrl: string | null,
  hasAny: boolean,
): void {
  for (let page = 1; page <= lastPage; page++) {
    doc.setPage(page);
    const topY =
      page === lastPage
        ? lastPageSigTopY
        : (tableBottomByPage.get(page) ?? margin) + PDF_SIGNATURE_AFTER_TABLE_GAP_MM;
    drawSignatureOrPlaceholder(
      doc,
      topY,
      margin,
      usableW,
      blockLeft,
      signGroupW,
      assinanteDisplay,
      rubricaAssinanteDataUrl,
      hasAny,
    );
  }
}

function drawSignatureBlock(
  doc: jsPDF,
  blockX: number,
  topY: number,
  blockWidth: number,
  textLines: DeparturesAssinanteTextLine[],
  rubricaPngDataUrl: string | null = null,
): number {
  const centerX = blockX + blockWidth / 2;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  const innerPad = 2;
  const maxTextW = Math.max(16, blockWidth - innerPad * 2);

  const wrappedLines: DeparturesAssinanteTextLine[] = [];
  for (const entry of textLines) {
    const chunks = doc.splitTextToSize(entry.text.trim(), maxTextW) as string[];
    for (const chunk of chunks) {
      wrappedLines.push({ text: chunk, bold: entry.bold, muted: entry.muted });
    }
  }

  let maxLineW = 0;
  for (const entry of wrappedLines) {
    doc.setFont("helvetica", entry.bold ? "bold" : "normal");
    doc.setFontSize(entry.muted ? 8 : entry.bold ? 10 : 9);
    maxLineW = Math.max(maxLineW, doc.getTextWidth(entry.text));
  }
  const lineW = Math.min(blockWidth, maxLineW + SIGNATURE_LINE_PAD_MM * 2);

  const lineY = topY + 4;
  doc.setDrawColor(40);
  doc.setLineWidth(0.35);
  doc.line(centerX - lineW / 2, lineY, centerX + lineW / 2, lineY);

  let nameStartY = lineY + 6;
  if (rubricaPngDataUrl) {
    const baseW = Math.min(blockWidth - 6, Math.max(38, lineW + 6));
    const imgH = 10 * PDF_RUBRICA_IMAGE_SCALE;
    const imgW = baseW * PDF_RUBRICA_IMAGE_SCALE;
    const ix = centerX - imgW / 2;
    const iy = lineY - imgH;
    try {
      addRubricaPngToPdf(doc, rubricaPngDataUrl, ix, iy, imgW, imgH);
    } catch {
      /* ignore */
    }
    nameStartY = Math.max(lineY + 6, iy + imgH + 2);
  }

  let ty = nameStartY;
  for (const entry of wrappedLines) {
    doc.setFont("helvetica", entry.bold ? "bold" : "normal");
    doc.setFontSize(entry.muted ? 8 : entry.bold ? 10 : 9);
    if (entry.muted) doc.setTextColor(70, 70, 70);
    else doc.setTextColor(0, 0, 0);
    doc.text(entry.text, centerX, ty, { align: "center" });
    ty += entry.muted ? 4.2 : 4.8;
  }
  doc.setTextColor(0, 0, 0);
  return ty + 5;
}

function safeFileSegment(value: string): string {
  return value.replace(/[^\d\-a-zA-ZÀ-ÿ]+/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "") || "documento";
}

const PDF_OCC_RUBRICA_W_MM = 22;
const PDF_OCC_RUBRICA_H_MM = 10;

function drawOccurrenceRubricaBeside(
  doc: jsPDF,
  rubricaRaw: string | undefined,
  x: number,
  y: number,
  maxHeightMm: number,
): void {
  const raw = (rubricaRaw ?? "").trim();
  if (!isRubricaImageDataUrl(raw)) return;
  const imgW = PDF_OCC_RUBRICA_W_MM * PDF_RUBRICA_IMAGE_SCALE;
  const imgH = Math.min(maxHeightMm, PDF_OCC_RUBRICA_H_MM * PDF_RUBRICA_IMAGE_SCALE);
  addRubricaPngToPdf(doc, raw, x, y, imgW, imgH);
}

function drawUnlinkedOccurrenceBlock(
  doc: jsPDF,
  entry: PdfOccurrenceEntry,
  leftX: number,
  y: number,
  blockWidthMm: number,
  pageH: number,
  margin: number,
  tableStartY: number,
  centerX: number,
  listTitle: string,
  dateLabel: string,
  resolveRubrica: (raw?: string) => string,
  sigReserveMm: number,
): number {
  doc.setFont("helvetica", "italic");
  doc.setFontSize(7.5);
  doc.setTextColor(55, 55, 55);
  const rubricaW =
    entry.rubrica && isRubricaImageDataUrl(entry.rubrica)
      ? PDF_OCC_RUBRICA_W_MM * PDF_RUBRICA_IMAGE_SCALE + 2
      : 0;
  const textW = Math.max(40, blockWidthMm - rubricaW);
  const lines = doc.splitTextToSize(`Ocorrências: ${entry.texto}`, textW) as string[];
  const lineH = 3.15;
  const textH = lines.length * lineH;
  const imgH =
    entry.rubrica && isRubricaImageDataUrl(entry.rubrica)
      ? PDF_OCC_RUBRICA_H_MM * PDF_RUBRICA_IMAGE_SCALE
      : 0;
  const blockH = Math.max(textH, imgH) + 1.5;
  const maxContentY = pageH - sigReserveMm;
  if (y + blockH > maxContentY) {
    doc.addPage();
    drawDeparturesPageHeader(doc, centerX, margin, listTitle, dateLabel);
    y = tableStartY;
  }
  for (let i = 0; i < lines.length; i++) {
    doc.text(lines[i]!, leftX, y + i * lineH);
  }
  if (entry.rubrica) {
    drawOccurrenceRubricaBeside(doc, resolveRubrica(entry.rubrica), leftX + textW + 1.5, y, blockH);
  }
  doc.setTextColor(0, 0, 0);
  return y + blockH + 1.5;
}

/**
 * Corpos únicos de passagem (texto padrão sem ocorrência não se repete).
 * O bloco «Observações do serviço do dia (…)» sai dos corpos individuais e aparece uma vez no fim.
 */
function corposPassagemUnicos(entries: PdfOccurrenceEntry[]): string[] {
  const out: string[] = [];
  let blocoObs = "";
  const obsRe = /Observações do serviço(?:\s+do dia\s*\([^)]*\))?[\s\S]*$/i;
  for (const entry of entries) {
    let corpo = (passagemServicoCorpoTexto(entry.texto) || entry.texto.trim()).trim();
    if (!corpo) continue;
    const m = corpo.match(obsRe);
    if (m?.[0]?.trim()) {
      if (!blocoObs) blocoObs = m[0].trim();
      corpo = stripBlocoObservacoesServico(corpo).trim();
    }
    if (corpo && !out.includes(corpo)) out.push(corpo);
  }
  if (blocoObs) out.push(blocoObs);
  return out;
}

function estimatePassagemServicoSectionHeightMm(
  doc: jsPDF,
  entries: PdfOccurrenceEntry[],
  blockWidthMm: number,
): number {
  const corpos = corposPassagemUnicos(entries);
  if (corpos.length === 0) return 0;
  let h = 8; // título
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  for (const corpo of corpos) {
    const lines = doc.splitTextToSize(corpo, blockWidthMm) as string[];
    h += lines.length * 3.4 + 3;
  }
  return h;
}

/**
 * Só o texto da passagem (sem rubrica ao lado — as rubricas ficam nas tabelas Passam/Recebem).
 * Não muda de folha: o bloco texto+tabelas é mantido junto pelo caller.
 */
function drawPassagemServicoSection(
  doc: jsPDF,
  entries: PdfOccurrenceEntry[],
  leftX: number,
  startY: number,
  blockWidthMm: number,
): number {
  const corpos = corposPassagemUnicos(entries);
  if (corpos.length === 0) return startY;
  let y = startY + 2;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(0, 0, 0);
  doc.text("Passagem de serviço", leftX, y);
  y += 5;

  for (const corpo of corpos) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    const lines = doc.splitTextToSize(corpo, blockWidthMm) as string[];
    for (let i = 0; i < lines.length; i++) {
      doc.text(lines[i]!, leftX, y + i * 3.4);
    }
    y += lines.length * 3.4 + 1.5;
  }
  return y;
}

function normalizeNomesMotoristasPdf(nomes: readonly string[] | undefined): string[] {
  const out = (nomes ?? [])
    .map((n) => n.trim())
    .filter((n) => n.length > 0 && n !== "—");
  while (out.length < 2) out.push("—");
  return out.slice(0, 4);
}

function passagemTabelaTemRubricaDigital(
  nomes: readonly string[],
  rubricasByKey: ReadonlyMap<string, string> | undefined,
): boolean {
  if (!rubricasByKey || rubricasByKey.size === 0) return false;
  return nomes.some((n) => {
    const key = normalizeDriverKey(n);
    const raw = key ? rubricasByKey.get(key) : undefined;
    return Boolean(raw && isRubricaImageDataUrl(raw));
  });
}

function estimatePassagemMotoristasTabelasHeightMm(
  saindo: readonly string[],
  entrando: readonly string[],
  rubricasPassam?: ReadonlyMap<string, string>,
  rubricasRecebem?: ReadonlyMap<string, string>,
): number {
  const saem = normalizeNomesMotoristasPdf(saindo);
  const entram = normalizeNomesMotoristasPdf(entrando);
  const rows = Math.max(saem.length, entram.length, 2);
  const rowH =
    passagemTabelaTemRubricaDigital(saem, rubricasPassam) ||
    passagemTabelaTemRubricaDigital(entram, rubricasRecebem)
      ? PDF_PASSAGEM_TABELAS_ROW_COM_RUBRICA_MM
      : PDF_PASSAGEM_TABELAS_ROW_MM;
  return PDF_PASSAGEM_TABELAS_BASE_MM + rows * rowH;
}

/**
 * Tabelas compactas: à esquerda quem passa (dia De); à direita quem recebe (dia Para).
 * A partir de 01/12/2026: se existir rubrica digital, desenha-a; senão, linha «Assinatura».
 */
function drawPassagemMotoristasTabelas(
  doc: jsPDF,
  leftX: number,
  topY: number,
  totalWidthMm: number,
  motoristasQueSaem: readonly string[],
  motoristasQueEntram: readonly string[],
  rubricasPassam: ReadonlyMap<string, string> | undefined,
  rubricasRecebem: ReadonlyMap<string, string> | undefined,
  resolveRubrica: (raw?: string) => string,
  recebemSemPassagemKeys?: ReadonlySet<string>,
): number {
  const saem = normalizeNomesMotoristasPdf(motoristasQueSaem);
  const entram = normalizeNomesMotoristasPdf(motoristasQueEntram);
  const rows = Math.max(saem.length, entram.length, 2);
  const rowH =
    passagemTabelaTemRubricaDigital(saem, rubricasPassam) ||
    passagemTabelaTemRubricaDigital(entram, rubricasRecebem)
      ? PDF_PASSAGEM_TABELAS_ROW_COM_RUBRICA_MM
      : PDF_PASSAGEM_TABELAS_ROW_MM;
  // Sem quebra de folha aqui: texto + tabelas ficam juntos (caller reserva espaço).
  const y = topY + 2;

  const gap = 6;
  const colW = (totalWidthMm - gap) / 2;
  const headerH = 5.2;
  const radius = 1;

  const drawCard = (
    x: number,
    title: string,
    nomes: string[],
    rubricasByKey: ReadonlyMap<string, string> | undefined,
    ressalvaKeys?: ReadonlySet<string>,
  ) => {
    const cardH = headerH + rows * rowH + 1.5;
    doc.setFillColor(248, 249, 251);
    doc.setDrawColor(210, 214, 220);
    doc.setLineWidth(0.25);
    doc.roundedRect(x, y, colW, cardH, radius, radius, "FD");

    doc.setFillColor(232, 236, 242);
    doc.roundedRect(x, y, colW, headerH, radius, radius, "F");
    doc.setDrawColor(210, 214, 220);
    doc.line(x, y + headerH, x + colW, y + headerH);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.5);
    doc.setTextColor(40, 45, 55);
    doc.text(title, x + colW / 2, y + 3.5, { align: "center" });

    for (let i = 0; i < rows; i++) {
      const rowTop = y + headerH + i * rowH;
      if (i > 0) {
        doc.setDrawColor(225, 228, 233);
        doc.setLineWidth(0.15);
        doc.line(x + 2, rowTop, x + colW - 2, rowTop);
      }
      const nome = nomes[i] || "—";
      const key = normalizeDriverKey(nome);
      const rubricaRaw = key && rubricasByKey ? rubricasByKey.get(key) : undefined;
      const rubricaEmbed =
        rubricaRaw && isRubricaImageDataUrl(rubricaRaw) ? resolveRubrica(rubricaRaw) : "";
      const hasRubrica = Boolean(rubricaEmbed && isRubricaImageDataUrl(rubricaEmbed));

      doc.setFont("helvetica", "bold");
      doc.setFontSize(6.2);
      doc.setTextColor(20, 20, 20);
      const nomeLines = doc.splitTextToSize(nome, colW - (hasRubrica ? 28 : 24)) as string[];
      doc.text(nomeLines[0] ?? "—", x + 2.5, rowTop + (hasRubrica ? 3.4 : 2.8));
      if (key && ressalvaKeys?.has(key)) {
        doc.setFont("helvetica", "italic");
        doc.setFontSize(4.8);
        doc.setTextColor(194, 65, 12);
        doc.text("Recebido sem passagem", x + 2.5, rowTop + (hasRubrica ? 6.4 : 5.4));
        doc.setTextColor(20, 20, 20);
      }

      const sigLeft = x + colW * 0.4;
      const sigRight = x + colW - 2.5;
      if (hasRubrica) {
        const imgW = PDF_PASSAGEM_TABELA_RUBRICA_W_MM;
        const imgH = Math.min(PDF_PASSAGEM_TABELA_RUBRICA_H_MM, rowH - 2);
        const imgX = sigRight - imgW;
        const imgY = rowTop + (rowH - imgH) / 2;
        addRubricaPngToPdf(doc, rubricaEmbed, imgX, imgY, imgW, imgH);
      } else {
        const lineY = rowTop + rowH - 1.6;
        doc.setDrawColor(70, 70, 70);
        doc.setLineWidth(0.25);
        doc.line(sigLeft, lineY, sigRight, lineY);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(5);
        doc.setTextColor(120, 120, 120);
        doc.text("Assinatura", sigLeft, lineY - 0.9);
      }
    }
    return cardH;
  };

  const leftH = drawCard(leftX, "Passam o serviço", saem, rubricasPassam);
  const rightH = drawCard(
    leftX + colW + gap,
    "Recebem o serviço",
    entram,
    rubricasRecebem,
    recebemSemPassagemKeys,
  );
  doc.setTextColor(0, 0, 0);
  return y + Math.max(leftH, rightH) + 2;
}

export interface DeparturesListPdfParams {
  listTitle: string;
  tipo: DepartureType;
  filterDate: string;
  rows: DepartureRecord[];
  signatures: DeparturesPdfSignatures;
  /** Ocorrências sem placa — entre tabela e assinatura, alinhadas à esquerda. */
  unlinkedOccurrences?: PdfOccurrenceEntry[];
  /** Motoristas com «S» no dia «De» (passam o serviço). */
  motoristasQueSaem?: string[];
  /** Motoristas com «S» no dia «Para» (recebem o serviço). */
  motoristasQueEntram?: string[];
  /** Rubricas digitais de quem passou (chave = normalizeDriverKey). */
  rubricasPassamPorMotorista?: ReadonlyMap<string, string> | Record<string, string>;
  /** Rubricas digitais de quem recebeu (chave = normalizeDriverKey). */
  rubricasRecebemPorMotorista?: ReadonlyMap<string, string> | Record<string, string>;
  /** Quem recebeu com a ressalva «serviço não passado» (chave = normalizeDriverKey). */
  recebemSemPassagemKeys?: ReadonlySet<string>;
  /** @deprecated Preferir motoristasQueSaem. */
  motoristasServicoDoDia?: string[];
}

function toRubricaMap(
  value: ReadonlyMap<string, string> | Record<string, string> | undefined,
): Map<string, string> | undefined {
  if (!value) return undefined;
  if (value instanceof Map) return value;
  return new Map(Object.entries(value));
}

/**
 * Monta o PDF em paisagem com a tabela de saídas e blocos de assinatura (quando houver).
 */
export async function buildDeparturesListPdf(params: DeparturesListPdfParams): Promise<{ doc: jsPDF; filename: string }> {
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const margin = 12;
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const usableW = pageW - 2 * margin;
  const tableSideOffset = Math.max(0, (usableW - TABLE_TOTAL_WIDTH_MM) / 2);
  const centerX = pageW / 2;

  const dateLabel = params.filterDate.trim() ? params.filterDate : "(data incompleta)";
  const tableStartY = margin + PAGE_HEADER_BLOCK_MM;
  const tableBottomByPage = new Map<number, number>();

  const omOrHospitalHead = params.tipo === "Ambulância" ? "Hospital" : "OM";
  const head = [
    ["Viatura", "Motorista", "Saída", "Destino", omOrHospitalHead, "KM saída", "KM chegada", "Chegada", "Setor", "Rubrica"],
  ];

  /** Índice da linha da tabela → índice em `params.rows`, ou `occ` para linha de ocorrências. */
  const rowMap: Array<number | "occ"> = [];
  const occRowMeta: PdfOccurrenceEntry[] = [];
  const tableBody: (
    | [string, string, string, string, string, string, string, string, string, string]
    | [{ content: string; colSpan: number; styles: Record<string, unknown> }]
  )[] = [];

  if (params.rows.length === 0) {
    tableBody.push(["—", "—", "—", "—", "—", "—", "—", "—", "—", "Nenhum registro"]);
  } else {
    const groups = groupDeparturesForListDisplay(params.rows);
    for (const g of groups) {
      const r = g.primary;
      const lr = { ...listRowFromRecord(r), destino: g.destinoDisplay, setor: g.setorDisplay };
      const rubricaCol = rubricaColunaPdf(r);
      const primaryIdx = params.rows.findIndex((x) => x.id === r.id);
      const omOrHospitalCell = params.tipo === "Ambulância" ? lr.hospital : lr.om;
      tableBody.push([
        lr.viatura,
        lr.motorista,
        lr.saida,
        lr.destino,
        omOrHospitalCell,
        lr.kmSaida,
        lr.kmChegada,
        lr.chegada,
        lr.setor,
        rubricaCol,
      ]);
      rowMap.push(primaryIdx >= 0 ? primaryIdx : 0);
      for (const rec of g.records) {
        const occ = (rec.ocorrencias ?? "").trim();
        if (occ) {
          const occRubrica = (rec.ocorrenciasRubrica ?? "").trim() || undefined;
          tableBody.push([
            {
              content: `Ocorrências: ${occ}`,
              colSpan: 10,
              styles: {
                fontSize: 6.2,
                fontStyle: "italic",
                textColor: [55, 55, 55],
                cellPadding: { top: 1.2, bottom: 1.6, left: 2, right: occRubrica ? 48 : 2 },
                halign: "left",
              },
            },
          ]);
          rowMap.push("occ");
          occRowMeta.push({ texto: occ, rubrica: occRubrica });
        }
      }
    }
  }

  const rubricaSources: string[] = [];
  for (const row of params.rows) {
    const raw = (row.rubrica ?? "").trim();
    if (isRubricaImageDataUrl(raw)) rubricaSources.push(raw);
    const occRaw = (row.ocorrenciasRubrica ?? "").trim();
    if (isRubricaImageDataUrl(occRaw)) rubricaSources.push(occRaw);
  }
  for (const entry of params.unlinkedOccurrences ?? []) {
    const raw = (entry.rubrica ?? "").trim();
    if (isRubricaImageDataUrl(raw)) rubricaSources.push(raw);
  }
  for (const map of [
    toRubricaMap(params.rubricasPassamPorMotorista),
    toRubricaMap(params.rubricasRecebemPorMotorista),
  ]) {
    if (!map) continue;
    for (const raw of map.values()) {
      if (isRubricaImageDataUrl(raw)) rubricaSources.push(raw);
    }
  }
  const rubricaEmbedBySource = await prepareRubricaDataUrlMapForPdf(rubricaSources);

  const resolveRubricaEmbed = (raw: string | undefined): string => {
    const trimmed = (raw ?? "").trim();
    if (!isRubricaImageDataUrl(trimmed)) return trimmed;
    return rubricaEmbedBySource.get(trimmed) ?? trimmed;
  };

  const { assinanteDivisao, assinanteRubricaDataUrl: assinanteRubricaOverride } = params.signatures;
  const hasAny = Boolean(assinanteDivisao);
  const assinanteDisplay = assinanteDivisao ? resolveDeparturesAssinanteDisplay(assinanteDivisao) : null;
  let rubricaAssinanteDataUrl: string | null = null;
  const overrideRubrica = (assinanteRubricaOverride ?? "").trim();
  if (overrideRubrica && isRubricaImageDataUrl(overrideRubrica)) {
    rubricaAssinanteDataUrl = await prepareRubricaDataUrlForPdf(overrideRubrica);
  } else if (assinanteDisplay?.rubricaThiagoPng) {
    const thiagoRaw = await fetchRubricaThiagoAsDataUrl();
    rubricaAssinanteDataUrl = thiagoRaw ? await prepareRubricaDataUrlForPdf(thiagoRaw) : null;
  }
  const signGroupW = Math.min(usableW, 168);
  const blockLeft = margin + (usableW - signGroupW) / 2;
  const sigHeight =
    hasAny && assinanteDisplay
      ? estimateSignatureBlockHeightMm(doc, signGroupW, assinanteDisplay.lines, rubricaAssinanteDataUrl)
      : PDF_SIGNATURE_PLACEHOLDER_HEIGHT_MM;

  const mostrarPassagemMotoristasPdf =
    params.tipo === "Ambulância" && incluirTabelasPassagemMotoristasNoPdf(params.filterDate);
  const allUnlinkedForSplit = (params.unlinkedOccurrences ?? []).filter((e) => e.texto.trim().length > 0);
  const passagemEntries = mostrarPassagemMotoristasPdf
    ? allUnlinkedForSplit.filter((e) => isPassagemServicoTexto(e.texto))
    : [];
  /** Passagem nunca entra como ocorrência avulsa; só no bloco próprio (≥ 01/12/2026). */
  const unlinkedOccEntries = allUnlinkedForSplit.filter((e) => !isPassagemServicoTexto(e.texto));
  const motoristasQueSaem = mostrarPassagemMotoristasPdf
    ? (params.motoristasQueSaem ?? params.motoristasServicoDoDia ?? [])
    : [];
  const motoristasQueEntram = mostrarPassagemMotoristasPdf ? (params.motoristasQueEntram ?? []) : [];
  const rubricasPassam = mostrarPassagemMotoristasPdf
    ? toRubricaMap(params.rubricasPassamPorMotorista)
    : undefined;
  const rubricasRecebem = mostrarPassagemMotoristasPdf
    ? toRubricaMap(params.rubricasRecebemPorMotorista)
    : undefined;
  const passagemTabelasH = mostrarPassagemMotoristasPdf
    ? estimatePassagemMotoristasTabelasHeightMm(
        motoristasQueSaem,
        motoristasQueEntram,
        rubricasPassam,
        rubricasRecebem,
      )
    : 0;
  const passagemReserveMm = mostrarPassagemMotoristasPdf
    ? estimatePassagemServicoSectionHeightMm(doc, passagemEntries, TABLE_TOTAL_WIDTH_MM) +
      passagemTabelasH +
      6
    : 0;

  /** Reserva inferior na folha atual da tabela (reduzida nas continuações via didDrawPage). */
  const tablePageBottomReserveMm =
    sigHeight + PDF_SIGNATURE_AFTER_TABLE_GAP_MM + passagemReserveMm;

  autoTable(doc, {
    startY: tableStartY,
    head,
    body: tableBody,
    styles: {
      fontSize: 6.5,
      cellPadding: { top: 0.55, bottom: 0.55, left: 0.9, right: 0.9 },
      overflow: "linebreak",
      valign: "middle",
    },
    headStyles: {
      fillColor: [230, 230, 235],
      textColor: [20, 20, 20],
      fontStyle: "bold",
      fontSize: 6.5,
      cellPadding: { top: 0.7, bottom: 0.7, left: 0.9, right: 0.9 },
      valign: "middle",
    },
    bodyStyles: { valign: "middle" },
    showHead: "everyPage",
    margin: {
      left: margin + tableSideOffset,
      right: margin + tableSideOffset,
      top: tableStartY,
      bottom: tablePageBottomReserveMm,
    },
    willDrawPage: (data) => {
      drawDeparturesPageHeader(doc, centerX, margin, params.listTitle, dateLabel);
      data.settings.margin.top = tableStartY;
    },
    didDrawPage: (data) => {
      if (data.cursor) {
        tableBottomByPage.set(data.pageNumber, data.cursor.y);
      }
      /** Folhas de continuação não reservam rodapé fixo — assinatura fica junto à tabela. */
      data.settings.margin.bottom = margin;
    },
    tableWidth: TABLE_TOTAL_WIDTH_MM,
    columnStyles: {
      0: { cellWidth: 26 },
      1: { cellWidth: 28 },
      2: { cellWidth: 16 },
      3: { cellWidth: 42 },
      4: { cellWidth: 22 },
      5: { cellWidth: 18 },
      6: { cellWidth: 18 },
      7: { cellWidth: 16 },
      8: { cellWidth: 28 },
      9: { cellWidth: 30 },
    },
    didParseCell: (data) => {
      if (data.section !== "body") return;
      if (rowMap[data.row.index] === "occ" && data.column.index === 0) {
        const meta = occRowMeta[data.row.index];
        if (meta?.rubrica && isRubricaImageDataUrl(meta.rubrica)) {
          data.cell.styles.minCellHeight = PDF_OCC_RUBRICA_CELL_MIN_HEIGHT_MM;
        }
        return;
      }
      if (data.column.index !== 9) return;
      const m = rowMap[data.row.index];
      if (m === "occ" || m === undefined) return;
      const row = params.rows[m];
      if (!row) return;
      const raw = (row.rubrica ?? "").trim();
      if (isRubricaImageDataUrl(raw)) {
        data.cell.text = [];
        data.cell.styles.minCellHeight = PDF_RUBRICA_CELL_MIN_HEIGHT_MM;
      }
    },
    didDrawCell: (data) => {
      if (data.section !== "body") return;
      if (rowMap[data.row.index] === "occ" && data.column.index === 0) {
        const meta = occRowMeta[data.row.index];
        if (meta?.rubrica) {
          const pad = 0.35;
          const imgW = PDF_OCC_RUBRICA_W_MM * PDF_RUBRICA_IMAGE_SCALE;
          const imgH = Math.min(data.cell.height - pad * 2, PDF_OCC_RUBRICA_H_MM * PDF_RUBRICA_IMAGE_SCALE);
          drawOccurrenceRubricaBeside(
            data.doc,
            resolveRubricaEmbed(meta.rubrica),
            data.cell.x + data.cell.width - imgW - pad,
            data.cell.y + pad,
            imgH,
          );
        }
        return;
      }
      if (data.column.index !== 9) return;
      const m = rowMap[data.row.index];
      if (m === "occ" || m === undefined) return;
      const row = params.rows[m];
      if (!row) return;
      const raw = (row.rubrica ?? "").trim();
      if (!isRubricaImageDataUrl(raw)) return;
      const embed = resolveRubricaEmbed(raw);
      /** Área útil da célula; rubrica centrada com escala plena (2× vs. configuração anterior). */
      const pad = 0.25;
      const innerW = Math.max(0.5, data.cell.width - pad * 2);
      const innerH = Math.max(0.5, data.cell.height - pad * 2);
      const scale = PDF_RUBRICA_TABLE_FILL * PDF_RUBRICA_IMAGE_SCALE;
      const iw = innerW * scale;
      const ih = innerH * scale;
      const ix = data.cell.x + pad + (innerW - iw) / 2;
      const iy = data.cell.y + pad + (innerH - ih) / 2;
      addRubricaPngToPdf(data.doc, embed, ix, iy, iw, ih);
    },
  });

  const finalY = (doc as JsPDFWithAutoTable).lastAutoTable?.finalY ?? tableStartY + 40;
  const lastPage = doc.getNumberOfPages();
  let lastPageSigTopY =
    (tableBottomByPage.get(lastPage) ?? finalY) + PDF_SIGNATURE_AFTER_TABLE_GAP_MM;

  const leftXContent = margin + tableSideOffset;
  const sigReserveMm = sigHeight + PDF_SIGNATURE_AFTER_TABLE_GAP_MM;

  if (unlinkedOccEntries.length > 0) {
    doc.setPage(lastPage);
    let y = finalY + 4;
    for (const entry of unlinkedOccEntries) {
      y = drawUnlinkedOccurrenceBlock(
        doc,
        entry,
        leftXContent,
        y,
        TABLE_TOTAL_WIDTH_MM,
        pageH,
        margin,
        tableStartY,
        centerX,
        params.listTitle,
        dateLabel,
        resolveRubricaEmbed,
        sigReserveMm + (mostrarPassagemMotoristasPdf ? passagemReserveMm : 0),
      );
    }
    lastPageSigTopY = y + 4;
  }

  if (mostrarPassagemMotoristasPdf) {
    doc.setPage(doc.getNumberOfPages());
    let y =
      unlinkedOccEntries.length > 0
        ? lastPageSigTopY
        : finalY + 4;
    const textoH = estimatePassagemServicoSectionHeightMm(
      doc,
      passagemEntries,
      TABLE_TOTAL_WIDTH_MM,
    );
    const tabelasH = estimatePassagemMotoristasTabelasHeightMm(
      motoristasQueSaem,
      motoristasQueEntram,
      rubricasPassam,
      rubricasRecebem,
    );
    // Texto da passagem + tabelas Passam/Recebem sempre na mesma folha.
    const blocoPassagemH = textoH + tabelasH + 6;
    if (y + blocoPassagemH > pageH - sigReserveMm) {
      doc.addPage();
      drawDeparturesPageHeader(doc, centerX, margin, params.listTitle, dateLabel);
      y = tableStartY;
    }
    y = drawPassagemServicoSection(
      doc,
      passagemEntries,
      leftXContent,
      y,
      TABLE_TOTAL_WIDTH_MM,
    );
    y = drawPassagemMotoristasTabelas(
      doc,
      leftXContent,
      y,
      TABLE_TOTAL_WIDTH_MM,
      motoristasQueSaem,
      motoristasQueEntram,
      rubricasPassam,
      rubricasRecebem,
      resolveRubricaEmbed,
      params.recebemSemPassagemKeys,
    );
    lastPageSigTopY = y + PDF_SIGNATURE_AFTER_PASSAGEM_GAP_MM;
  }

  stampSignaturesNearContent(
    doc,
    tableBottomByPage,
    doc.getNumberOfPages(),
    lastPageSigTopY,
    margin,
    usableW,
    blockLeft,
    signGroupW,
    assinanteDisplay,
    rubricaAssinanteDataUrl,
    hasAny,
  );

  const slugTipo = params.tipo === "Ambulância" ? "ambulancia" : "administrativas";
  const slugData = safeFileSegment(params.filterDate.trim() || "sem-data");
  const filename = `saidas-${slugTipo}-${slugData}.pdf`;
  return { doc, filename };
}

export async function downloadDeparturesListPdf(params: DeparturesListPdfParams): Promise<void> {
  const { doc, filename } = await buildDeparturesListPdf(params);
  doc.save(filename);
}

/** Descarrega vários PDFs em sequência (evita bloquear pop-ups do navegador). */
export async function downloadDeparturesListPdfsInSequence(
  paramsList: DeparturesListPdfParams[],
): Promise<void> {
  for (let i = 0; i < paramsList.length; i++) {
    await downloadDeparturesListPdf(paramsList[i]);
    if (i < paramsList.length - 1) {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
}

export async function getDeparturesListPdfBlob(params: DeparturesListPdfParams): Promise<{ blob: Blob; filename: string }> {
  const { doc, filename } = await buildDeparturesListPdf(params);
  return { blob: doc.output("blob"), filename };
}
