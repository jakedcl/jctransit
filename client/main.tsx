import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/inter/latin-700.css";
import "@fontsource/archivo-black/latin-400.css";
import "./shell/map-panel/map-panel.css";
import "./styles/app.css";
import { render } from "preact";
import { App } from "./App";

render(<App />, document.getElementById("app")!);
