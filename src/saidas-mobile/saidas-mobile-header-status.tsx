type Props = {
  motoristaLogado: string | null;
  /** Conta autenticada (superutilizador), se diferente do efectivo. */
  authMotorista?: string | null;
  onLogout: () => void;
};

/** Faixa de sessão do motorista no cabeçalho mobile. */
export function SaidasMobileHeaderStatus({ motoristaLogado, authMotorista = null, onLogout }: Props) {
  const logado = motoristaLogado?.trim() ?? "";
  const auth = authMotorista?.trim() ?? "";
  const operarComo = Boolean(auth && logado && auth.toLowerCase() !== logado.toLowerCase());

  return (
    <div
      className={
        logado
          ? "saidas-mobile-header-session saidas-mobile-header-session--active"
          : "saidas-mobile-header-session"
      }
      aria-label="Estado da sessão"
      title={
        logado
          ? operarComo
            ? `Conta ${auth} a operar como ${logado}`
            : `Motorista logado: ${logado}`
          : "Nenhum motorista autenticado no mobile"
      }
    >
      <span className="saidas-mobile-header-session-dot" aria-hidden />
      <span className="saidas-mobile-header-session-label">
        {operarComo ? "Operar como" : "Motorista"}
      </span>
      {logado ? (
        <>
          <span className="saidas-mobile-header-session-value">{logado}</span>
          <button type="button" className="saidas-mobile-header-session-logout" onClick={onLogout}>
            Sair
          </button>
        </>
      ) : (
        <span className="saidas-mobile-header-session-empty">Login obrigatório</span>
      )}
    </div>
  );
}
