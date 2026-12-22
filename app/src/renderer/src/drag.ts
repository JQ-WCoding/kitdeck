// Follows the mouse from a divider until the button is let go. `cursor` says which way the divider moves.
export function follow(e: React.MouseEvent, move: (ev: MouseEvent) => void, cursor: "col" | "row" = "col") {
  e.preventDefault();
  const up = () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); document.body.classList.remove("dragging", cursor); };
  document.body.classList.add("dragging", cursor);
  window.addEventListener("mousemove", move);
  window.addEventListener("mouseup", up);
}
