import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { applySettings, readSettings } from "./lib/applySettings";
import "@fontsource-variable/geist/wght.css";
import "./style.css";

const start = () =>
  ReactDOM.createRoot(document.getElementById("app") as HTMLElement).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );

// First the settings, so the app never shows up in the wrong size. It also starts when the window can't be scaled.
applySettings(readSettings()).then(start, (error) => {
  console.error("The UI scale could not be set.", error);
  start();
});
