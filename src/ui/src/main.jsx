import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import App from "./App.jsx";
import "./index.css";

function Root() {
  const [needRefresh, setNeedRefresh] = useState(false);
  const [updateSW] = useState(() =>
    registerSW({
      immediate: true,
      onNeedRefresh() {
        setNeedRefresh(true);
      }
    })
  );

  return <App needRefresh={needRefresh} onUpdateSW={() => updateSW(true)} />;
}

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <Root />
  </StrictMode>
);
