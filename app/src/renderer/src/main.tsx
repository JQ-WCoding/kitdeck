import { createRoot } from "react-dom/client";
import "@xterm/xterm/css/xterm.css";
import "./style.css";
import App from "./App";
import Boundary from "./Boundary";

createRoot(document.getElementById("root")!).render(<Boundary name="kitdeck" variant="root"><App /></Boundary>);
