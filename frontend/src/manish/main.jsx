import React from "react";
import ReactDOM from "react-dom/client";
import ManishApp from "./App.jsx";
import "../design/index.css";
import { initPwa } from "../pwa.js";

document.documentElement.dataset.theme = "light";
document.documentElement.classList.add("manish-document");
initPwa();
ReactDOM.createRoot(document.getElementById("root")).render(<ManishApp/>);
