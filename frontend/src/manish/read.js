// A companion refresh is all-or-nothing. A failed file read must never look
// like a successfully loaded invoice with no PDF or unpaid metadata.
export async function readInvoicePages(makeQuery, label, pageSize = 500) {
  const rows = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await makeQuery().range(from, from + pageSize - 1);
    if (error) throw new Error(`${label}: ${error.message || "Could not load invoice data"}`);
    rows.push(...(data || []));
    if (!data || data.length < pageSize) return rows;
  }
}

export function createRequestEpoch() {
  let value = 0;
  return { next: () => ++value, invalidate: () => { value++; }, current: ticket => ticket === value };
}
