// Tracks only tabs waiting for authorization. Once a PDF has opened it is
// the user's separate tab; closing the details panel does not close it.
export function createInvoiceOpener(getUrl, openTab) {
  let generation = 0;
  const pending = new Set();
  return {
    invalidate() {
      generation++;
      for (const tab of pending) tab.close();
      pending.clear();
    },
    async open(path) {
      const ticket = generation;
      const tab = openTab();
      if (tab) { tab.opener = null; pending.add(tab); }
      try {
        const url = await getUrl(path);
        if (ticket !== generation || tab?.closed) { tab?.close(); return { cancelled: true }; }
        if (tab) tab.location.replace(url);
        return { url, blocked: !tab };
      } catch (error) {
        tab?.close();
        return ticket !== generation ? { cancelled: true } : { error: error.message || "Could not open the invoice. Try again." };
      } finally { if (tab) pending.delete(tab); }
    },
  };
}
