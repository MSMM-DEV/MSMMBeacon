import React, { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Icon } from "../icons.jsx";
import { usePwa, promptInstall } from "../pwa.js";

export function InstallApp() {
  const { installed, canInstall } = usePwa();
  const [help, setHelp] = useState(false);
  const onInstall = async () => {
    if (canInstall) {
      const result = await promptInstall();
      if (result?.outcome !== "unavailable") return;
    }
    setHelp(true);
  };
  if (installed) return null;
  const isMac = /Mac/i.test(navigator.platform || navigator.userAgent);
  return <>
    <button type="button" className="mi-button mi-button-primary" onClick={onInstall}><Icon name="download" size={15}/>Install app</button>
    <Dialog.Root open={help} onOpenChange={setHelp}>
      <Dialog.Portal>
        <Dialog.Overlay className="mi-dialog-overlay"/>
        <Dialog.Content className="mi-install-dialog">
          <Dialog.Title>Keep Manish Invoices on your desktop</Dialog.Title>
          <Dialog.Description>Install this page to open your invoice sheet in its own app window.</Dialog.Description>
          <ol>
            <li>Open this page in Chrome.</li>
            <li>Open the ⋮ menu, choose <strong>Cast, save, and share</strong>, then <strong>Install page as app…</strong></li>
            <li>Confirm the name <strong>Manish Invoices</strong> and install.</li>
            <li>{isMac ? "Right-click its Dock icon, then choose Options → Keep in Dock." : "Right-click the app icon and pin it to your taskbar."}</li>
          </ol>
          <p>For a desktop shortcut, open <code>chrome://apps</code>, right-click Manish Invoices, and choose <strong>Create shortcut</strong>.</p>
          {isMac && <p>In Safari, use <strong>File → Add to Dock</strong>.</p>}
          <Dialog.Close className="mi-button">Done</Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </>;
}
