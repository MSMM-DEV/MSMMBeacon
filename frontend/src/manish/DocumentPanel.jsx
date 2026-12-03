import React, { useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Icon } from "../icons.jsx";
import { fmtMoney, fmtDate, getInvoiceFileSignedUrl } from "../data.js";
import { manishPaymentStatus } from "../utils/manish-xlsx.js";
import { createInvoiceOpener } from "./open-invoice.js";

export function DocumentPanel({ detail, onClose, openerRef }) {
  const [selectedPath, setSelectedPath] = useState(null);
  const [retry, setRetry] = useState(0);
  const [preview, setPreview] = useState({ url: "", error: "", loading: false });
  const opener = useRef(null);
  if (!opener.current) opener.current = createInvoiceOpener(path => getInvoiceFileSignedUrl(path, 60), () => window.open("", "_blank"));
  const file = detail?.files.find(f => f.file_path === selectedPath) || detail?.files[0];
  const filePath = file?.file_path;
  useEffect(() => {
    let cancelled = false;
    setPreview({ url: "", error: "", loading: !!filePath });
    if (filePath) getInvoiceFileSignedUrl(filePath, 60)
      .then(url => { if (!cancelled) setPreview({ url, error: "", loading: false }); })
      .catch(error => { if (!cancelled) setPreview({ url: "", error: error.message || "Could not open this invoice.", loading: false }); });
    return () => { cancelled = true; opener.current.invalidate(); };
  }, [filePath, retry]);

  if (!detail) return null;
  const status = manishPaymentStatus({ paid: detail.paid, hasFile: detail.files.length > 0, amount: detail.amount });
  const statusText = detail.paid ? detail.isSub ? "Paid to sub" : "Received by MSMM"
    : status === "submitted" ? "Submitted · awaiting payment" : "Unpaid";
  const openInTab = async () => {
    if (!filePath) return;
    const result = await opener.current.open(filePath);
    if (result.cancelled) return;
    if (result.error) setPreview(p => ({ ...p, error: result.error }));
    else if (result.blocked) setPreview({ url: result.url, error: "The browser blocked the new tab. Use the invoice link below.", loading: false });
  };
  const isPdf = /\.pdf$/i.test(file?.file_name || filePath || "") || file?.mime_type === "application/pdf";
  return <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="mi-dialog-overlay"/>
      <Dialog.Content className="mi-document-panel" onCloseAutoFocus={event => { event.preventDefault(); openerRef?.current?.focus?.(); }}>
        <header className="mi-document-header">
          <div><Dialog.Title>{detail.partyName}</Dialog.Title>
            <Dialog.Description>{detail.row.projectNumber} · {detail.row.type} · {detail.monthTitle}</Dialog.Description></div>
          <Dialog.Close className="mi-icon-button" aria-label="Close invoice details"><Icon name="x" size={20}/></Dialog.Close>
        </header>
        <div className="mi-document-info">
          <p className="mi-document-project">{detail.row.name}</p>
          <div className="mi-document-amount">{fmtMoney(detail.amount || 0)}<span className="mi-payment-label" data-state={status}>{statusText}</span></div>
          {!detail.month.isActual && <p className="mi-note">Projection month. Status reflects the payment and documents already recorded.</p>}
          {detail.month.invoiceNumber && !detail.isSub && <p>Invoice <strong>{detail.month.invoiceNumber}</strong></p>}
          {detail.paidAt && <p>Paid {fmtDate(detail.paidAt)}</p>}
          {!detail.isSub && <p className="mi-note">Project total and MSMM use the same recorded payment status.</p>}
        </div>
        {detail.files.length ? <>
          <div className="mi-document-files" aria-label="Attached invoices">
            {detail.files.map((item, index) => <button key={item.id || item.file_path} type="button"
              aria-pressed={item.file_path === filePath} onClick={() => setSelectedPath(item.file_path)}>
              <Icon name="file" size={16}/><span>{item.file_name || `Invoice ${index + 1}`}</span>
            </button>)}
          </div>
          <div className="mi-preview-toolbar"><span>{detail.files.length} attached invoice{detail.files.length > 1 ? "s" : ""}</span>
            <button type="button" className="mi-button" onClick={openInTab}><Icon name="external" size={14}/>Open in new tab</button>
          </div>
          <div className="mi-document-preview" aria-busy={preview.loading}>
            {preview.loading && <p role="status">Opening invoice…</p>}
            {preview.error && <div role="alert" className="mi-preview-error"><p>{preview.error}</p>
              <button className="mi-button" onClick={() => setRetry(n => n + 1)}>Try again</button>
              {preview.url && <a href={preview.url} target="_blank" rel="noopener noreferrer">View invoice</a>}
            </div>}
            {!preview.loading && !preview.error && preview.url && (isPdf
              ? <iframe title={file.file_name || "Invoice preview"} src={preview.url} referrerPolicy="no-referrer"/>
              : <div><p>This file opens in a separate tab.</p><button className="mi-button" onClick={openInTab}>View invoice</button></div>)}
          </div>
        </> : <div className="mi-no-invoice"><Icon name="file" size={28}/><h3>No invoice attached</h3>
          <p>{detail.paid ? "The payment is recorded in Beacon. There is no invoice file for this entry." : "No invoice file has been attached to this entry in Beacon."}</p></div>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
