import { FlaskConical, ShieldCheck, UserPlus, UsersRound } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../components/ui/button";
import { CloudSyncIndicator } from "../components/cloud-sync-indicator";
import { useUnlinkedOccurrences } from "../context/unlinked-occurrences-context";
import {
  clearMobileDemoExample,
  isMobileDemoModeActive,
  MOBILE_DEMO_MODE_EVENT,
} from "../lib/mobileDemoExamples";
import { cn } from "../lib/utils";
import { MobileDemoExamplesModal } from "./mobile-demo-examples-modal";
import { SaidasHeaderEscalaPao } from "./saidas-header-escala-pao";
import { SaidasMobileHeaderStatus } from "./saidas-mobile-header-status";
import { MOBILE_MODAL_OVERLAY_CLASS } from "./mobileModalOverlayClass";

type Props = {
  motoristaLogado: string | null;
  authMotorista?: string | null;
  /** Superutilizador: lista para «operar como». */
  operarComoOptions?: string[];
  onOperarComoChange?: (motorista: string) => void;
  /** Superutilizador (e-mail): botão de dados de exemplo. */
  showDemoExamples?: boolean;
  /** Dia de referência para os exemplos (dd/mm/aaaa). */
  demoDataParaPtBr?: string;
  onLogout: () => void;
  onDetalheServico: () => void;
  onVistoria: () => void;
  onOcorrencias: () => void;
  onPassagemServico: () => void;
  onVistoriaAdministrativa: () => void;
  onCadastroMotorista: () => void;
};

/** Cabeçalho mobile reorganizado: marca, ferramentas, ações e sessão. */
export function SaidasMobileHeader({
  motoristaLogado,
  authMotorista = null,
  operarComoOptions,
  onOperarComoChange,
  showDemoExamples = false,
  demoDataParaPtBr,
  onLogout,
  onDetalheServico,
  onVistoria,
  onOcorrencias,
  onPassagemServico,
  onVistoriaAdministrativa,
  onCadastroMotorista,
}: Props) {
  const {
    removeUnlinkedOccurrencesByIds,
    removeRecebimentoRubricaDaPassagem,
  } = useUnlinkedOccurrences();
  const [operarComoOpen, setOperarComoOpen] = useState(false);
  const [demoOpen, setDemoOpen] = useState(false);
  const [demoActive, setDemoActive] = useState(() => isMobileDemoModeActive());
  const [demoBusy, setDemoBusy] = useState(false);
  const showOperarComo =
    Boolean(operarComoOptions && operarComoOptions.length > 0 && onOperarComoChange);
  const ativo = motoristaLogado?.trim() || "";

  useEffect(() => {
    const sync = () => setDemoActive(isMobileDemoModeActive());
    window.addEventListener(MOBILE_DEMO_MODE_EVENT, sync);
    return () => window.removeEventListener(MOBILE_DEMO_MODE_EVENT, sync);
  }, []);

  function escolherMotorista(nome: string) {
    onOperarComoChange?.(nome);
    setOperarComoOpen(false);
  }

  async function handleDemoIconClick() {
    if (demoBusy) return;
    if (demoActive) {
      setDemoBusy(true);
      try {
        await clearMobileDemoExample({
          removeUnlinkedOccurrencesByIds,
          removeRecebimentoRubricaDaPassagem,
        });
        setDemoActive(false);
      } catch (e) {
        console.error("[SOT] Desactivar exemplo:", e);
        window.alert(
          e instanceof Error ? e.message : "Não foi possível desactivar o modo exemplo.",
        );
      } finally {
        setDemoBusy(false);
      }
      return;
    }
    setDemoOpen(true);
  }

  return (
    <header
      className="saidas-mobile-header sticky top-0 z-20 w-full min-w-0 px-3 pt-[calc(0.35rem+var(--safe-top))] sm:px-4"
      style={{ paddingTop: "max(0.35rem, var(--safe-top))" }}
    >
      <div className="saidas-mobile-header-shell mx-auto max-w-lg">
        <div className="saidas-mobile-header-row saidas-mobile-header-row--top">
          <div className="saidas-mobile-header-brand">
            <span className="saidas-mobile-header-brand-kicker">SOT</span>
            <h1 className="saidas-mobile-header-brand-title">Saídas</h1>
          </div>
          <div className="saidas-mobile-header-toolbar" aria-label="Ferramentas">
            <SaidasHeaderEscalaPao />
            {showOperarComo ? (
              <button
                type="button"
                onClick={() => setOperarComoOpen(true)}
                className="saidas-mobile-header-icon-btn"
                aria-haspopup="dialog"
                aria-expanded={operarComoOpen}
                aria-label="Operar como outro motorista"
                title={ativo ? `Operar como: ${ativo}` : "Operar como"}
              >
                <UsersRound className="h-[1.05rem] w-[1.05rem] text-[hsl(var(--primary))]" aria-hidden />
              </button>
            ) : null}
            {showDemoExamples ? (
              <button
                type="button"
                onClick={() => void handleDemoIconClick()}
                className={cn(
                  "saidas-mobile-header-icon-btn",
                  demoActive && "saidas-mobile-header-icon-btn--demo-active",
                )}
                aria-haspopup={demoActive ? undefined : "dialog"}
                aria-expanded={demoActive ? undefined : demoOpen}
                aria-pressed={demoActive}
                aria-label={
                  demoActive
                    ? "Desactivar modo exemplo"
                    : "Carregar dados de exemplo"
                }
                title={demoActive ? "Modo exemplo activo — toque para desactivar" : "Dados de exemplo"}
                disabled={demoBusy}
              >
                <FlaskConical
                  className={cn(
                    "h-[1.05rem] w-[1.05rem]",
                    demoActive ? "text-white" : "text-[hsl(var(--primary))]",
                  )}
                  aria-hidden
                />
              </button>
            ) : null}
            <button
              type="button"
              onClick={onVistoriaAdministrativa}
              className="saidas-mobile-header-icon-btn"
              aria-label="Vistoria administrativa — motorista e senha"
              title="Vistoria administrativa"
            >
              <ShieldCheck className="h-[1.05rem] w-[1.05rem] text-[hsl(var(--primary))]" aria-hidden />
            </button>
            <button
              type="button"
              onClick={onCadastroMotorista}
              className="saidas-mobile-header-icon-btn"
              aria-label={
                motoristaLogado?.trim()
                  ? "Trocar motorista logado"
                  : "Login do motorista (e-mail e senha)"
              }
              title={motoristaLogado?.trim() ? "Trocar motorista" : "Login do motorista"}
            >
              <UserPlus className="h-4 w-4 text-[hsl(var(--primary))]" aria-hidden />
            </button>
            <CloudSyncIndicator variant="iconOnly" />
          </div>
        </div>

        <nav className="saidas-mobile-header-row saidas-mobile-header-row--actions" aria-label="Ações rápidas">
          <button
            type="button"
            onClick={onDetalheServico}
            className="saidas-mobile-header-chip saidas-mobile-header-chip--detalhe"
          >
            Detalhe
          </button>
          <button
            type="button"
            onClick={onVistoria}
            className="saidas-mobile-header-chip saidas-mobile-header-chip--vistoria"
          >
            Vistoria
          </button>
          <button
            type="button"
            onClick={onOcorrencias}
            className="saidas-mobile-header-chip saidas-mobile-header-chip--ocorrencias"
          >
            Ocorrências com VTR
          </button>
        </nav>
        <nav className="saidas-mobile-header-row saidas-mobile-header-row--passagem" aria-label="Passagem de serviço">
          <button
            type="button"
            onClick={onPassagemServico}
            className="saidas-mobile-header-chip saidas-mobile-header-chip--passagem"
          >
            Passagem de serviço
          </button>
        </nav>

        <div className="saidas-mobile-header-row saidas-mobile-header-row--session">
          <SaidasMobileHeaderStatus
            motoristaLogado={motoristaLogado}
            authMotorista={authMotorista}
            onLogout={onLogout}
          />
        </div>
      </div>

      {showOperarComo && operarComoOpen ? (
        <div
          className={`${MOBILE_MODAL_OVERLAY_CLASS} z-[450]`}
          role="dialog"
          aria-modal="true"
          aria-labelledby="operar-como-modal-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setOperarComoOpen(false);
          }}
          onTouchEnd={(e) => {
            if (e.target === e.currentTarget) setOperarComoOpen(false);
          }}
        >
          <div
            className="flex max-h-[min(32rem,78vh)] w-full max-w-sm flex-col rounded-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] p-4 shadow-2xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <h2
              id="operar-como-modal-title"
              className="text-lg font-semibold text-[hsl(var(--foreground))]"
            >
              Operar como
            </h2>
            <p className="mt-1 text-sm text-[hsl(var(--muted-foreground))]">
              Conta {authMotorista?.trim() || "admin"} — escolha o motorista efectivo.
            </p>
            <ul className="mt-3 min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain pr-0.5">
              {operarComoOptions!.map((nome) => {
                const selected = ativo.toLowerCase() === nome.trim().toLowerCase();
                return (
                  <li key={nome}>
                    <button
                      type="button"
                      onClick={() => escolherMotorista(nome)}
                      className={
                        selected
                          ? "flex min-h-11 w-full items-center rounded-xl bg-[hsl(var(--primary))] px-3 text-left text-sm font-semibold text-[hsl(var(--primary-foreground))]"
                          : "flex min-h-11 w-full items-center rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 text-left text-sm text-[hsl(var(--foreground))]"
                      }
                      aria-current={selected ? "true" : undefined}
                    >
                      {nome}
                    </button>
                  </li>
                );
              })}
            </ul>
            <Button
              type="button"
              variant="outline"
              className="mt-4 min-h-11 w-full rounded-xl font-semibold"
              onClick={() => setOperarComoOpen(false)}
            >
              Fechar
            </Button>
          </div>
        </div>
      ) : null}

      {showDemoExamples ? (
        <MobileDemoExamplesModal
          open={demoOpen}
          onOpenChange={setDemoOpen}
          motoristaLogado={motoristaLogado}
          dataParaPtBr={demoDataParaPtBr}
          onActivated={() => setDemoActive(true)}
        />
      ) : null}
    </header>
  );
}
