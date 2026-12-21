import { useEffect, useRef } from "react";

// Mount once directly under .app, outside all scroll and clipping containers.
export default function Tooltip() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const tip = ref.current!;
    const root = tip.parentElement!;
    let target: Element | null = null;
    let timer: number | undefined;

    function hide() {
      window.clearTimeout(timer);
      target = null;
      tip.hidden = true;
    }

    function hover(e: PointerEvent) {
      const el = e.target as Element;
      const next = e.buttons || el.closest(".term, .md") ? null : el.closest("[data-tip], [aria-label]:not([role=dialog])");
      if (next === target) return;
      hide();
      if (!next) return;
      target = next;
      timer = window.setTimeout(() => {
        if (!next.matches(":hover")) return hide();
        tip.textContent = next.getAttribute("data-tip") || next.getAttribute("aria-label");
        tip.hidden = false;
        const box = next.getBoundingClientRect();
        const x = e.clientX - tip.offsetWidth / 2;
        const y = box.bottom + 6 + tip.offsetHeight <= window.innerHeight - 8
          ? box.bottom + 6 : box.top - tip.offsetHeight - 6;
        tip.style.left = Math.max(8, Math.min(x, window.innerWidth - tip.offsetWidth - 8)) + "px";
        tip.style.top = Math.max(8, y) + "px";
      }, 300);
    }

    const controller = new AbortController();
    const { signal } = controller;
    root.addEventListener("pointerover", hover, { signal });
    root.addEventListener("pointerleave", hide, { signal });
    root.addEventListener("pointerdown", hide, { signal, capture: true });
    root.addEventListener("scroll", hide, { signal, capture: true });
    window.addEventListener("keydown", hide, { signal, capture: true });
    window.addEventListener("blur", hide, { signal });
    window.addEventListener("resize", hide, { signal });
    return () => {
      hide();
      controller.abort();
    };
  }, []);
  return <div ref={ref} className="tooltip" role="tooltip" hidden />;
}
