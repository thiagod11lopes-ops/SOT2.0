/**
 * Publica em `:root` a área realmente visível (visualViewport) como `--vv-h` e `--vv-top`.
 * No iOS/Safari o teclado virtual e a barra do navegador não reduzem o viewport de layout:
 * modais `fixed inset-0` ficam com os botões (OK/Cancelar) atrás do teclado ou da barra.
 * Os modais mobile usam estas variáveis para caber na área visível.
 */
export function installVisualViewportVars(): () => void {
  if (typeof window === "undefined") return () => {};
  const root = document.documentElement;
  const vv = window.visualViewport;
  let raf = 0;

  const apply = () => {
    raf = 0;
    const h = vv ? vv.height : window.innerHeight;
    const top = vv ? vv.offsetTop : 0;
    root.style.setProperty("--vv-h", `${Math.round(h)}px`);
    root.style.setProperty("--vv-top", `${Math.round(top)}px`);
  };
  const schedule = () => {
    if (raf) return;
    raf = window.requestAnimationFrame(apply);
  };

  apply();
  vv?.addEventListener("resize", schedule);
  vv?.addEventListener("scroll", schedule);
  window.addEventListener("resize", schedule);
  window.addEventListener("orientationchange", schedule);

  return () => {
    if (raf) window.cancelAnimationFrame(raf);
    vv?.removeEventListener("resize", schedule);
    vv?.removeEventListener("scroll", schedule);
    window.removeEventListener("resize", schedule);
    window.removeEventListener("orientationchange", schedule);
    root.style.removeProperty("--vv-h");
    root.style.removeProperty("--vv-top");
  };
}
