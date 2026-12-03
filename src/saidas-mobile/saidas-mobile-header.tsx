import { ShieldCheck, UserPlus } from "lucide-react";
import { CloudSyncIndicator } from "../components/cloud-sync-indicator";
import { SaidasHeaderEscalaPao } from "./saidas-header-escala-pao";
import { SaidasMobileHeaderStatus } from "./saidas-mobile-header-status";

type Props = {
  motoristaLogado: string | null;
  authMotorista?: string | null;
  /** Superutilizador: lista para «operar como». */
  operarComoOptions?: string[];
  onOperarComoChange?: (motorista: string) => void;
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
  onLogout,
  onDetalheServico,
  onVistoria,
  onOcorrencias,
  onPassagemServico,
  onVistoriaAdministrativa,
  onCadastroMotorista,
}: Props) {
  const showOperarComo =
    Boolean(operarComoOptions && operarComoOptions.length > 0 && onOperarComoChange);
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

        {showOperarComo ? (
          <div className="saidas-mobile-header-row px-0.5 pb-1">
            <label className="flex w-full min-w-0 flex-col gap-1 text-left">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-[hsl(var(--muted-foreground))]">
                Conta {authMotorista?.trim() || "admin"} — operar como
              </span>
              <select
                className="min-h-10 w-full rounded-xl border border-[hsl(var(--border))] bg-[hsl(var(--background))] px-3 text-sm text-[hsl(var(--foreground))] outline-none focus:ring-2 focus:ring-[hsl(var(--ring))]/40"
                value={motoristaLogado?.trim() || ""}
                onChange={(e) => onOperarComoChange?.(e.target.value)}
                aria-label="Selecionar motorista para operar"
              >
                {operarComoOptions!.map((nome) => (
                  <option key={nome} value={nome}>
                    {nome}
                  </option>
                ))}
              </select>
            </label>
          </div>
        ) : null}

        <div className="saidas-mobile-header-row saidas-mobile-header-row--session">
          <SaidasMobileHeaderStatus
            motoristaLogado={motoristaLogado}
            authMotorista={authMotorista}
            onLogout={onLogout}
          />
        </div>
      </div>
    </header>
  );
}
