import { useEffect, useId, useMemo, useRef, useState } from "react";
import { mergeViaturasCatalog, useCatalogItems } from "../context/catalog-items-context";
import { useDetalheServico } from "../context/detalhe-servico-context";
import { useUnlinkedOccurrences } from "../context/unlinked-occurrences-context";
import {
  getCurrentDatePtBr,
  isCompleteDatePtBr,
  normalizeDatePtBrWithCaret,
} from "../lib/dateFormat";
import { loadActiveMobileMotorista } from "../lib/mobileMotoristaCredentials";
import { usePassagemTextoPadrao } from "../context/passagem-texto-padrao-context";
import { useNovaOcorrenciaAvisos } from "../context/nova-ocorrencia-avisos-context";
import {
  formatBlocoObservacoesServico,
  formatTextosPassagensParaRecebimento,
  buildPassagemNaoPassadaTexto,
  isPassagemServicoDiaCompleta,
  listMotoristasPassagemPendente,
  listObservacoesRecebimentoDiaAnterior,
  listPassagensServicoDoDia,
  listPassagensServicoDoMotoristaNoDia,
  mergeTextoPassagemComObservacoesAnteriores,
  motoristaJaConfirmouRecebimentoNoDia,
  passagemServicoCorpoTexto,
  PASSAGEM_OBSERVACOES_AO_RECEBER_TITULO,
  PASSAGEM_SERVICO_SEM_OCORRENCIA_TEXTO,
  resolvePassagemPapelEscala,
  tituloObservacoesServicoDoDia,
  type PassagemPapelEscala,
} from "../lib/passagemServico";
import { labelItemVistoria, registrarAlteracaoVistoriaDoMotorista } from "../lib/ocorrenciaVistoria";
import { isRubricaImageDataUrl } from "../lib/rubricaDrawing";
import type { ChecklistKey } from "../lib/vistoriaInspectionShared";
import { OcorrenciaVistoriaItemSelect } from "../components/ocorrencia-vistoria-item-select";
import {
  buildDemoPassagemTexto,
  buildDemoPassagemVirtual,
  buildDemoRecebimentoObservacao,
  DEMO_FINISH_ALERT,
  resolveDemoDates,
  type MobileDemoExampleKind,
} from "../lib/mobileDemoExamples";
import { cn } from "../lib/utils";
import { Button } from "../components/ui/button";
import { MOBILE_MODAL_OVERLAY_CLASS } from "./mobileModalOverlayClass";
import { RubricaSignaturePad, type RubricaSignaturePadHandle } from "./rubrica-signature-pad";
import { ReuseLastRubricaButton } from "./reuse-last-rubrica-button";
import type { UnlinkedDepartureOccurrence } from "../types/unlinkedOccurrence";

export { PASSAGEM_SERVICO_SEM_OCORRENCIA_TEXTO };

type Modo = "sem" | "com";
type Fluxo = "passagem" | "recebimento";

type PassagemPayload = {
  dataSaida: string;
  tipo: "Ambulância";
  texto: string;
  motorista?: string;
};

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultDatePtBr: string;
  motoristaLogado?: string | null;
  /** Modo exemplo: abre o fluxo e não grava ao confirmar. */
  demoKind?: Extract<MobileDemoExampleKind, "passagem" | "recebimento"> | null;
};

export function PassagemServicoModal({
  open,
  onOpenChange,
  defaultDatePtBr,
  motoristaLogado = null,
  demoKind = null,
}: Props) {
  const titleId = useId();
  const replaceTitleId = useId();
  const escolhaTitleId = useId();
  const foraEscalaTitleId = useId();
  const rubricaTitleId = useId();
  const textId = useId();
  const viaturaVistoriaId = useId();
  const obsRecebimentoId = useId();
  const dataDeId = useId();
  const dataParaId = useId();
  const { bundle } = useDetalheServico();
  const { items: catalogItems } = useCatalogItems();
  const viaturasVistoria = useMemo(() => mergeViaturasCatalog(catalogItems), [catalogItems]);
  const { items, addUnlinkedOccurrence, replaceUnlinkedOccurrences, addRecebimentoRubricaAPassagens } =
    useUnlinkedOccurrences();
  const { textoPadrao: passagemTextoPadrao } = usePassagemTextoPadrao();
  const { pushAviso } = useNovaOcorrenciaAvisos();

  const [modo, setModo] = useState<Modo>("sem");
  const [texto, setTexto] = useState(passagemTextoPadrao);
  const [dataDe, setDataDe] = useState("");
  const [dataPara, setDataPara] = useState("");
  const [fluxo, setFluxo] = useState<Fluxo | null>(null);
  const [escolhaOpen, setEscolhaOpen] = useState(false);
  const [foraEscalaOpen, setForaEscalaOpen] = useState(false);
  const [replaceConfirmOpen, setReplaceConfirmOpen] = useState(false);
  const [rubricaOpen, setRubricaOpen] = useState(false);
  const [pendingReplaceIds, setPendingReplaceIds] = useState<string[]>([]);
  const [pendingPayload, setPendingPayload] = useState<PassagemPayload | null>(null);
  const [passagensRecebimento, setPassagensRecebimento] = useState<UnlinkedDepartureOccurrence[]>(
    [],
  );
  const [observacaoRecebimento, setObservacaoRecebimento] = useState("");
  const [gravandoRubrica, setGravandoRubrica] = useState(false);
  const [viaturaVistoria, setViaturaVistoria] = useState("");
  const [itemVistoria, setItemVistoria] = useState<ChecklistKey | "">("");
  const rubricaPadRef = useRef<RubricaSignaturePadHandle>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const motoristaNome = useMemo(
    () => (motoristaLogado ?? loadActiveMobileMotorista() ?? "").trim(),
    [motoristaLogado],
  );

  useEffect(() => {
    if (!open) return;
    setModo("sem");
    const { de, para } = resolveDemoDates(defaultDatePtBr || getCurrentDatePtBr());
    setDataDe(de);
    setDataPara(para);
    setReplaceConfirmOpen(false);
    setRubricaOpen(false);
    setPendingReplaceIds([]);
    setPendingPayload(null);
    setPassagensRecebimento([]);
    setObservacaoRecebimento("");
    setViaturaVistoria("");
    setItemVistoria("");
    setEscolhaOpen(false);
    setForaEscalaOpen(false);
    setFluxo(null);

    if (demoKind === "passagem") {
      setTexto(buildDemoPassagemTexto(motoristaNome, de, para));
      setFluxo("passagem");
      return;
    }
    if (demoKind === "recebimento") {
      setTexto(passagemTextoPadrao);
      setObservacaoRecebimento(buildDemoRecebimentoObservacao(motoristaNome));
      setPassagensRecebimento([
        buildDemoPassagemVirtual({
          motoristaQuePassa: "Colega de plantão (demo)",
          dataDe: de,
          dataPara: para,
        }),
      ]);
      setFluxo("recebimento");
      return;
    }

    setTexto(passagemTextoPadrao);
    const papel: PassagemPapelEscala = resolvePassagemPapelEscala(bundle, motoristaNome, de, para);
    if (!motoristaNome) {
      setForaEscalaOpen(true);
      return;
    }
    if (papel === "nenhum") {
      setForaEscalaOpen(true);
      return;
    }
    if (papel === "ambos") {
      setEscolhaOpen(true);
      return;
    }
    if (papel === "sair") {
      setFluxo("passagem");
      return;
    }
    // Entrar: recebimento sempre permitido; se a passagem estiver incompleta,
    // o recebimento é registado com a ressalva «serviço não passado».
    setFluxo("recebimento");
  }, [open, bundle, motoristaNome, onOpenChange, passagemTextoPadrao, demoKind, defaultDatePtBr]);

  const passagensDoDiaDe = useMemo(
    () => (isCompleteDatePtBr(dataDe) ? listPassagensServicoDoDia(items, dataDe) : []),
    [items, dataDe],
  );

  useEffect(() => {
    if (!open || fluxo !== "recebimento") return;
    if (demoKind === "recebimento") return;
    setPassagensRecebimento(passagensDoDiaDe);
  }, [open, fluxo, passagensDoDiaDe, demoKind]);

  /** Motoristas do plantão anterior que ainda não passaram (recebimento com ressalva). */
  const motoristasPassagemPendente =
    fluxo === "recebimento" && demoKind !== "recebimento" && isCompleteDatePtBr(dataDe)
      ? listMotoristasPassagemPendente(bundle, items, dataDe)
      : [];
  const passagemIncompleta = motoristasPassagemPendente.length > 0;

  if (!open) return null;

  function fechar() {
    setReplaceConfirmOpen(false);
    setRubricaOpen(false);
    setEscolhaOpen(false);
    setForaEscalaOpen(false);
    setPendingReplaceIds([]);
    setPendingPayload(null);
    setPassagensRecebimento([]);
    setObservacaoRecebimento("");
    setFluxo(null);
    onOpenChange(false);
  }

  function escolherModo(next: Modo) {
    setModo(next);
    if (next === "sem") setTexto(passagemTextoPadrao);
    else setTexto("");
  }

  function buildPayload(): PassagemPayload | null {
    const textoFinal = texto.trim();
    if (!textoFinal) return null;
    if (!isCompleteDatePtBr(dataDe) || !isCompleteDatePtBr(dataPara)) return null;
    const rotulo = modo === "sem" ? "Sem alterações" : "Com alterações";
    const dataSaida = dataDe.trim() || defaultDatePtBr.trim();
    const textoComItem =
      modo === "com" && itemVistoria && viaturaVistoria
        ? `[${labelItemVistoria(itemVistoria)} — ${viaturaVistoria}] ${textoFinal}`
        : textoFinal;
    const corpoComObs = mergeTextoPassagemComObservacoesAnteriores(textoComItem, items, dataSaida);
    return {
      dataSaida,
      tipo: "Ambulância",
      texto: `[Passagem de serviço — ${rotulo} — ${dataDe.trim()} → ${dataPara.trim()}]\n${corpoComObs}`,
      motorista: motoristaNome || undefined,
    };
  }

  function abrirModalRubricaPassagem(replaceIds: readonly string[]) {
    const payload = buildPayload();
    if (!payload) return;
    setPendingReplaceIds([...replaceIds]);
    setPendingPayload(payload);
    setReplaceConfirmOpen(false);
    setRubricaOpen(true);
  }

  function confirmarPassagem() {
    if (modo === "com" && demoKind !== "passagem") {
      if (!viaturaVistoria) {
        window.alert("Escolha a viatura a que se refere a alteração.");
        return;
      }
      if (!itemVistoria) {
        window.alert("Escolha o item da vistoria (Lanternagem, Elétrica, etc.).");
        return;
      }
    }
    const payload = buildPayload();
    if (!payload) return;
    if (demoKind === "passagem") {
      abrirModalRubricaPassagem([]);
      return;
    }
    // Só a passagem deste motorista — a do colega de plantão permanece.
    const minhas = listPassagensServicoDoMotoristaNoDia(items, payload.dataSaida, motoristaNome);
    if (minhas.length > 0) {
      setReplaceConfirmOpen(true);
      return;
    }
    abrirModalRubricaPassagem([]);
  }

  function confirmarSubstituicao() {
    const payload = buildPayload();
    if (!payload) return;
    const minhas = listPassagensServicoDoMotoristaNoDia(items, payload.dataSaida, motoristaNome);
    abrirModalRubricaPassagem(minhas.map((e) => e.id));
  }

  function iniciarRecebimentoRubrica() {
    if (passagensRecebimento.length === 0 && !(passagemIncompleta && demoKind !== "recebimento")) return;
    if (demoKind !== "recebimento") {
      if (motoristaJaConfirmouRecebimentoNoDia(items, dataDe, motoristaNome)) {
        window.alert("O recebimento desta passagem já foi confirmado por si.");
        return;
      }
    }
    setRubricaOpen(true);
  }

  async function commitRubrica() {
    if (gravandoRubrica) return;
    const dataUrl = (rubricaPadRef.current?.getDataUrl() ?? "").trim();
    if (!dataUrl || !isRubricaImageDataUrl(dataUrl)) {
      window.alert("Desenhe a rubrica antes de confirmar.");
      return;
    }

    if (demoKind === "passagem" || demoKind === "recebimento") {
      window.alert(DEMO_FINISH_ALERT);
      fechar();
      return;
    }

    setGravandoRubrica(true);
    try {
      if (fluxo === "recebimento") {
        // Passagem incompleta no momento da gravação → recebimento com ressalva.
        const semPassagem = !isPassagemServicoDiaCompleta(bundle, itemsRef.current, dataDe);
        if (passagensRecebimento.length === 0 && !semPassagem) return;
        const obs = observacaoRecebimento.trim();
        // Uma rubrica por cada passagem do plantão — gravação única na nuvem.
        await addRecebimentoRubricaAPassagens({
          passagemIds: passagensRecebimento.map((p) => p.id),
          motorista: motoristaNome,
          rubrica: dataUrl,
          observacao: obs || undefined,
          ...(semPassagem
            ? {
                semPassagem: true,
                passagemNaoPassada: {
                  dataSaida: dataDe.trim(),
                  texto: buildPassagemNaoPassadaTexto(dataDe, dataPara),
                },
              }
            : {}),
        });
        if (obs) {
          pushAviso({
            description: obs,
            source: "passagem_observacao_recebimento",
            sourceId: passagensRecebimento[0]?.id,
          });
        }
        fechar();
        return;
      }

      const payload = pendingPayload ?? buildPayload();
      if (!payload) return;
      const args = { ...payload, rubrica: dataUrl };
      if (modo === "com") {
        if (!motoristaNome || !viaturaVistoria || !itemVistoria) {
          window.alert("Identifique o motorista, a viatura e o item da vistoria antes de confirmar.");
          return;
        }
        try {
          // Alteração vai também para a vistoria, em nome do motorista que passa o serviço.
          await registrarAlteracaoVistoriaDoMotorista({
            motorista: motoristaNome,
            viatura: viaturaVistoria,
            dataPtBr: payload.dataSaida,
            checklistKey: itemVistoria,
            observacao: texto.trim(),
            rubricaDataUrl: dataUrl,
          });
        } catch (e) {
          console.error("[SOT] Gravar alteração da passagem na vistoria:", e);
          window.alert(
            e instanceof Error
              ? e.message
              : "Não foi possível gravar a alteração na vistoria. Tente novamente.",
          );
          return;
        }
      }
      if (pendingReplaceIds.length > 0) {
        await replaceUnlinkedOccurrences(pendingReplaceIds, args);
      } else {
        await addUnlinkedOccurrence(args);
      }
      if (modo === "com") {
        const corpo = (passagemServicoCorpoTexto(payload.texto) || payload.texto.trim()).trim();
        if (corpo) {
          pushAviso({
            description: corpo,
            source: "passagem_com_ocorrencia",
          });
        }
      }
      fechar();
    } catch (e) {
      // O provider já mostra alerta de falha na nuvem; mantém o modal aberto para nova tentativa.
      console.error("[SOT] Gravar passagem/recebimento:", e);
    } finally {
      setGravandoRubrica(false);
    }
  }

  const datasOk = isCompleteDatePtBr(dataDe) && isCompleteDatePtBr(dataPara);
  const textoRecebimento = formatTextosPassagensParaRecebimento(passagensRecebimento);
  const textosRecebimentoUnicos = new Set(
    passagensRecebimento
      .map((p) => (passagemServicoCorpoTexto(p.texto) || p.texto.trim()).trim())
      .filter(Boolean),
  ).size;
  const jaRecebeu = motoristaNome
    ? motoristaJaConfirmouRecebimentoNoDia(items, dataDe, motoristaNome)
    : false;
  const observacoesAnterioresInfo = isCompleteDatePtBr(dataDe)
    ? listObservacoesRecebimentoDiaAnterior(items, dataDe)
    : { observacoes: [], dataDiaAnteriorPtBr: null as string | null };
  const blocoObservacoesAnteriores =
    observacoesAnterioresInfo.dataDiaAnteriorPtBr != null
      ? formatBlocoObservacoesServico(
          observacoesAnterioresInfo.observacoes,
          observacoesAnterioresInfo.dataDiaAnteriorPtBr,
        )
      : "";
  const tituloObsPassagem =
    observacoesAnterioresInfo.dataDiaAnteriorPtBr != null
      ? tituloObservacoesServicoDoDia(observacoesAnterioresInfo.dataDiaAnteriorPtBr)
      : "";

  return (
    <div
      className={cn(MOBILE_MODAL_OVERLAY_CLASS, "z-[520]")}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onMouseDown={(e) => {
        if (
          e.target === e.currentTarget &&
          !replaceConfirmOpen &&
          !rubricaOpen &&
          !escolhaOpen &&
          !foraEscalaOpen
        ) {
          fechar();
        }
      }}
    >
      {foraEscalaOpen ? (
        <div
          className="mt-10 w-full max-w-md rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-4 shadow-2xl"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <h2 id={foraEscalaTitleId} className="text-base font-semibold text-[hsl(var(--foreground))]">
            Fora da escala de serviço
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-[hsl(var(--muted-foreground))]">
            {motoristaNome ? (
              <>
                O motorista <span className="font-semibold text-[hsl(var(--foreground))]">{motoristaNome}</span>{" "}
                não consta na escala de serviço para saída (dia anterior) nem para entrada (dia atual). A passagem
                ou o recebimento de serviço só estão disponíveis aos motoristas designados no Detalhe de Serviço.
              </>
            ) : (
              <>
                Não foi possível identificar o motorista autenticado. Inicie sessão no aplicativo móvel para
                registar a passagem ou o recebimento de serviço.
              </>
            )}
          </p>
          <div className="mt-4 flex justify-end">
            <Button type="button" className="min-h-10 rounded-xl font-semibold" onClick={fechar}>
              Entendido
            </Button>
          </div>
        </div>
      ) : null}

      {escolhaOpen ? (
        <div
          className="mt-10 w-full max-w-md rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-4 shadow-2xl"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <h2 id={escolhaTitleId} className="text-base font-semibold text-[hsl(var(--foreground))]">
            Selecionar operação
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-[hsl(var(--muted-foreground))]">
            O motorista <span className="font-semibold text-[hsl(var(--foreground))]">{motoristaNome}</span>{" "}
            figura na escala tanto na saída quanto na entrada de serviço. Indique a operação que deseja
            realizar.
          </p>
          <div className="mt-4 flex flex-col gap-2">
            <Button
              type="button"
              className="min-h-11 w-full rounded-xl font-semibold"
              onClick={() => {
                setEscolhaOpen(false);
                setFluxo("passagem");
              }}
            >
              Passar o serviço
            </Button>
            <Button
              type="button"
              variant="outline"
              className="min-h-11 w-full rounded-xl font-semibold"
              onClick={() => {
                setEscolhaOpen(false);
                setFluxo("recebimento");
              }}
            >
              Receber o serviço
            </Button>
            <Button type="button" variant="ghost" className="min-h-10 w-full rounded-xl" onClick={fechar}>
              Cancelar
            </Button>
          </div>
        </div>
      ) : null}

      {fluxo === "passagem" ? (
        <div className="flex max-h-[min(calc(var(--vv-h,100dvh)-2rem),40rem)] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] shadow-xl">
          <div className="shrink-0 border-b border-[hsl(var(--border))] px-4 py-3">
            <h2 id={titleId} className="text-base font-semibold text-[hsl(var(--foreground))]">
              Passagem de serviço
            </h2>
            <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">
              Motorista: <span className="font-medium text-[hsl(var(--foreground))]">{motoristaNome || "—"}</span>
              {" · "}Registo de quem passa o serviço.
            </p>
          </div>

          <div className="sot-modal-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3">
            <div className="space-y-2">
              <p className="text-sm font-semibold text-[hsl(var(--foreground))]">Data da passagem</p>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor={dataDeId} className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
                    De (data anterior)
                  </label>
                  <input
                    id={dataDeId}
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="dd/mm/aaaa"
                    value={dataDe}
                    onChange={(e) => {
                      const el = e.target;
                      const start = el.selectionStart ?? el.value.length;
                      const { value, caret } = normalizeDatePtBrWithCaret(el.value, start);
                      setDataDe(value);
                      requestAnimationFrame(() => {
                        try {
                          el.setSelectionRange(caret, caret);
                        } catch {
                          /* ignore */
                        }
                      });
                    }}
                    className="h-10 w-full rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-2 text-center font-mono text-sm tabular-nums text-[hsl(var(--foreground))] shadow-sm placeholder:text-[hsl(var(--muted-foreground))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor={dataParaId} className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
                    Para (data atual)
                  </label>
                  <input
                    id={dataParaId}
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="dd/mm/aaaa"
                    value={dataPara}
                    onChange={(e) => {
                      const el = e.target;
                      const start = el.selectionStart ?? el.value.length;
                      const { value, caret } = normalizeDatePtBrWithCaret(el.value, start);
                      setDataPara(value);
                      requestAnimationFrame(() => {
                        try {
                          el.setSelectionRange(caret, caret);
                        } catch {
                          /* ignore */
                        }
                      });
                    }}
                    className="h-10 w-full rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-2 text-center font-mono text-sm tabular-nums text-[hsl(var(--foreground))] shadow-sm placeholder:text-[hsl(var(--muted-foreground))] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]"
                  />
                </div>
              </div>
            </div>

            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold text-[hsl(var(--foreground))]">Situação</legend>
              <label
                className={cn(
                  "flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5",
                  modo === "sem"
                    ? "border-[hsl(var(--primary))] bg-[hsl(var(--primary))]/10"
                    : "border-[hsl(var(--border))] bg-[hsl(var(--muted))]/30",
                )}
              >
                <input
                  type="radio"
                  name="passagem-modo"
                  className="mt-1 h-4 w-4 accent-[hsl(var(--primary))]"
                  checked={modo === "sem"}
                  onChange={() => escolherModo("sem")}
                />
                <span className="min-w-0">
                  <span className="block text-sm font-bold text-[hsl(var(--foreground))]">Sem alterações</span>
                  <span className="mt-0.5 block text-xs text-[hsl(var(--muted-foreground))]">
                    Texto padrão de passagem sem anormalidades (editável).
                  </span>
                </span>
              </label>
              <label
                className={cn(
                  "flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5",
                  modo === "com"
                    ? "border-[hsl(var(--primary))] bg-[hsl(var(--primary))]/10"
                    : "border-[hsl(var(--border))] bg-[hsl(var(--muted))]/30",
                )}
              >
                <input
                  type="radio"
                  name="passagem-modo"
                  className="mt-1 h-4 w-4 accent-[hsl(var(--primary))]"
                  checked={modo === "com"}
                  onChange={() => escolherModo("com")}
                />
                <span className="min-w-0">
                  <span className="block text-sm font-bold text-[hsl(var(--foreground))]">Com alterações</span>
                  <span className="mt-0.5 block text-xs text-[hsl(var(--muted-foreground))]">
                    Campo livre para descrever as alterações.
                  </span>
                </span>
              </label>
            </fieldset>

            {modo === "com" ? (
              <div className="space-y-3 rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted))]/25 px-3 py-3">
                <div className="space-y-1.5">
                  <label
                    htmlFor={viaturaVistoriaId}
                    className="text-sm font-medium text-[hsl(var(--foreground))]"
                  >
                    Viatura (obrigatório)
                  </label>
                  <select
                    id={viaturaVistoriaId}
                    value={viaturaVistoria}
                    onChange={(e) => setViaturaVistoria(e.target.value)}
                    className="h-10 w-full rounded-md border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 text-sm"
                  >
                    <option value="">— Selecionar —</option>
                    {viaturasVistoria.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
                <OcorrenciaVistoriaItemSelect
                  value={itemVistoria}
                  onChange={setItemVistoria}
                  label="Item da vistoria (obrigatório)"
                  hint="A alteração vai também para a vistoria em seu nome, neste item (não substitui a vistoria completa do dia)."
                />
              </div>
            ) : null}

            <div className="space-y-1.5">
              <label htmlFor={textId} className="text-sm font-semibold text-[hsl(var(--foreground))]">
                Texto da passagem
              </label>
              <textarea
                id={textId}
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
                rows={modo === "sem" ? 7 : 6}
                placeholder={
                  modo === "com"
                    ? "Descreva as alterações e as condições da passagem de serviço…"
                    : undefined
                }
                className="w-full resize-y rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-sm leading-relaxed text-[hsl(var(--foreground))] shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))]"
              />
            </div>

            {blocoObservacoesAnteriores ? (
              <div className="space-y-1.5">
                <p className="text-sm font-semibold text-[hsl(var(--foreground))]">
                  {tituloObsPassagem}
                </p>
                <p className="text-xs text-[hsl(var(--muted-foreground))]">
                  Observações do recebimento do plantão anterior — entram automaticamente nesta passagem e no
                  PDF, para leitura de quem recebe.
                </p>
                <div className="max-h-[min(28vh,12rem)] overflow-y-auto rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted))]/25 px-3 py-3 text-sm leading-relaxed text-[hsl(var(--foreground))] whitespace-pre-wrap">
                  {blocoObservacoesAnteriores.replace(
                    new RegExp(
                      `^${tituloObsPassagem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*`,
                      "i",
                    ),
                    "",
                  )}
                </div>
              </div>
            ) : null}
          </div>

          <div className="sot-modal-footer flex shrink-0 gap-2 bg-[hsl(var(--card))] border-t border-[hsl(var(--border))] px-4 py-3">
            <Button type="button" variant="outline" className="flex-1" onClick={fechar}>
              Cancelar
            </Button>
            <Button
              type="button"
              className="flex-1"
              disabled={texto.trim().length === 0 || !datasOk}
              onClick={confirmarPassagem}
            >
              Confirmar
            </Button>
          </div>
        </div>
      ) : null}

      {fluxo === "recebimento" ? (
        <div className="flex max-h-[min(calc(var(--vv-h,100dvh)-2rem),40rem)] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] shadow-xl">
          <div className="shrink-0 border-b border-[hsl(var(--border))] px-4 py-3">
            <h2 className="text-base font-semibold text-[hsl(var(--foreground))]">Recebimento de serviço</h2>
            <p className="mt-1 text-xs text-[hsl(var(--muted-foreground))]">
              Motorista: <span className="font-medium text-[hsl(var(--foreground))]">{motoristaNome || "—"}</span>
              {" · "}Confirme a leitura do texto registado por quem passou o serviço.
            </p>
          </div>

          <div className="sot-modal-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3">
            <p className="text-xs text-[hsl(var(--muted-foreground))]">
              Período: <span className="font-mono text-[hsl(var(--foreground))]">{dataDe || "—"}</span>
              {" → "}
              <span className="font-mono text-[hsl(var(--foreground))]">{dataPara || "—"}</span>
            </p>

            {passagemIncompleta ? (
              <div className="rounded-lg border border-orange-500/50 bg-orange-500/10 px-3 py-3 text-sm leading-relaxed text-[hsl(var(--foreground))]">
                <p className="font-semibold">Atenção: o serviço não foi passado.</p>
                <p className="mt-1">
                  A passagem do dia <span className="font-semibold">{dataDe || "indicado"}</span> ainda não foi
                  registada por{" "}
                  <span className="font-semibold">{motoristasPassagemPendente.join(", ")}</span>. Ao confirmar,
                  recebe o serviço <span className="font-semibold">com a ressalva de que o serviço não foi
                  passado</span>, e as saídas de ambulância ficam liberadas para si.
                </p>
              </div>
            ) : null}

            {passagensRecebimento.length === 0 && !passagemIncompleta ? (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-3 text-sm text-[hsl(var(--foreground))]">
                Ainda não existe passagem de serviço registada para o dia{" "}
                <span className="font-semibold">{dataDe || "indicado"}</span>. Aguarde o registo de quem sai de
                serviço antes de confirmar o recebimento.
              </div>
            ) : (
              <div className="space-y-2">
                {passagensRecebimento.length > 0 ? (
                  <>
                    <p className="text-sm font-semibold text-[hsl(var(--foreground))]">
                      {textosRecebimentoUnicos > 1 ? "Textos das passagens" : "Texto da passagem"}
                    </p>
                    <div className="max-h-[min(40vh,18rem)] overflow-y-auto rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--muted))]/25 px-3 py-3 text-sm leading-relaxed text-[hsl(var(--foreground))] whitespace-pre-wrap">
                      {textoRecebimento || "—"}
                    </div>
                  </>
                ) : null}
                {jaRecebeu ? (
                  <p className="text-xs font-medium text-emerald-700">
                    Recebimento já confirmado com a sua rubrica.
                  </p>
                ) : (
                  <p className="text-xs text-[hsl(var(--muted-foreground))]">
                    {passagemIncompleta
                      ? "Ao confirmar, assume o recebimento do serviço na situação em que se encontra (não passado), apondo a sua rubrica."
                      : "Ao confirmar, declara ter lido o conteúdo acima e assume o recebimento do serviço nas condições descritas, apondo a sua rubrica."}
                  </p>
                )}

                <div className="space-y-1.5 pt-1">
                  <label
                    htmlFor={obsRecebimentoId}
                    className="text-sm font-semibold text-[hsl(var(--foreground))]"
                  >
                    {PASSAGEM_OBSERVACOES_AO_RECEBER_TITULO}
                  </label>
                  <textarea
                    id={obsRecebimentoId}
                    value={observacaoRecebimento}
                    onChange={(e) => setObservacaoRecebimento(e.target.value)}
                    rows={4}
                    disabled={jaRecebeu}
                    placeholder="Opcional — no próximo dia aparecem como «Observações do serviço do dia (dd/mm/aaaa)» na passagem e no PDF."
                    className="w-full resize-y rounded-lg border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 py-2 text-sm leading-relaxed text-[hsl(var(--foreground))] shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--ring))] disabled:opacity-60"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="sot-modal-footer flex shrink-0 gap-2 bg-[hsl(var(--card))] border-t border-[hsl(var(--border))] px-4 py-3">
            <Button type="button" variant="outline" className="flex-1" onClick={fechar}>
              Fechar
            </Button>
            <Button
              type="button"
              className="flex-1"
              disabled={(passagensRecebimento.length === 0 && !passagemIncompleta) || jaRecebeu}
              onClick={iniciarRecebimentoRubrica}
            >
              {passagemIncompleta ? "Receber com ressalva" : "Confirmar recebimento"}
            </Button>
          </div>
        </div>
      ) : null}

      {replaceConfirmOpen ? (
        <div
          className={cn(MOBILE_MODAL_OVERLAY_CLASS, "z-[530] items-center pt-12")}
          role="dialog"
          aria-modal="true"
          aria-labelledby={replaceTitleId}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setReplaceConfirmOpen(false);
          }}
        >
          <div
            className="mt-10 w-full max-w-md rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-4 shadow-2xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h3 id={replaceTitleId} className="text-base font-semibold text-[hsl(var(--foreground))]">
              Passagem já registada
            </h3>
            <p className="mt-2 text-sm text-[hsl(var(--muted-foreground))]">
              Já existe a sua passagem de serviço para o dia{" "}
              <span className="font-semibold text-[hsl(var(--foreground))]">
                {dataDe.trim() || "selecionado"}
              </span>
              . Se confirmar, apenas a sua passagem anterior será substituída — a do outro motorista do
              plantão permanece.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                className="min-h-10 rounded-xl font-medium"
                onClick={() => setReplaceConfirmOpen(false)}
              >
                Cancelar
              </Button>
              <Button type="button" className="min-h-10 rounded-xl font-semibold" onClick={confirmarSubstituicao}>
                Substituir
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {rubricaOpen ? (
        <div
          className={cn(MOBILE_MODAL_OVERLAY_CLASS, "z-[540]")}
          role="dialog"
          aria-modal="true"
          aria-labelledby={rubricaTitleId}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              setRubricaOpen(false);
              setPendingPayload(null);
              setPendingReplaceIds([]);
            }
          }}
        >
          <div
            className="max-h-[calc(var(--vv-h,100dvh)-2rem)] w-full max-w-lg overflow-y-auto rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-4 shadow-2xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h2 id={rubricaTitleId} className="mb-3 text-lg font-semibold text-[hsl(var(--foreground))]">
              Rubrica
            </h2>
            <p className="mb-2 text-sm text-[hsl(var(--muted-foreground))]">
              {fluxo === "recebimento"
                ? "Desenhe a sua rubrica para confirmar o recebimento do serviço conforme o texto apresentado."
                : "Desenhe a rubrica com o dedo ou o rato. Ela aparece junto ao texto da passagem no PDF."}
            </p>
            <RubricaSignaturePad
              key={`passagem-rubrica-${fluxo}-${pendingPayload?.dataSaida ?? passagensRecebimento[0]?.id ?? "nova"}`}
              ref={rubricaPadRef}
              motoristaLabel={motoristaNome || null}
            />
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <ReuseLastRubricaButton
                motorista={motoristaNome}
                className="min-h-11 rounded-xl font-medium"
                onLoad={(url) => rubricaPadRef.current?.loadDataUrl(url)}
              />
              <Button
                type="button"
                className="min-h-11 rounded-xl font-medium text-black"
                onClick={() => rubricaPadRef.current?.clearPad()}
              >
                Limpar
              </Button>
              <Button
                type="button"
                className="min-h-11 rounded-xl font-medium text-black"
                disabled={gravandoRubrica}
                onClick={() => {
                  setRubricaOpen(false);
                  setPendingPayload(null);
                  setPendingReplaceIds([]);
                }}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                className="min-h-11 rounded-xl font-semibold text-black"
                disabled={gravandoRubrica}
                onClick={() => void commitRubrica()}
              >
                {gravandoRubrica ? "A gravar…" : "OK"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
