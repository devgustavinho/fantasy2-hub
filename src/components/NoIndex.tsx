import { useEffect } from "react";

/** Injeta robots noindex/nofollow enquanto a rota estiver montada. */
export function NoIndex() {
  useEffect(() => {
    let meta = document.querySelector('meta[name="robots"]');
    const created = !meta;
    if (!meta) {
      meta = document.createElement("meta");
      meta.setAttribute("name", "robots");
      document.head.appendChild(meta);
    }
    const previous = meta.getAttribute("content");
    meta.setAttribute("content", "noindex, nofollow");
    return () => {
      if (created && meta?.parentNode) {
        meta.parentNode.removeChild(meta);
      } else if (meta && previous != null) {
        meta.setAttribute("content", previous);
      } else if (meta) {
        meta.removeAttribute("content");
      }
    };
  }, []);

  return null;
}
