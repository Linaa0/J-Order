import type { Response } from 'express';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';

export interface ExportColumn {
  header: string;
  key: string;
  width?: number;
  type?: 'text' | 'number' | 'money' | 'date' | 'datetime' | 'weight';
}

export interface ExportTable {
  title: string;
  subtitle?: string;
  filename: string;
  columns: ExportColumn[];
  rows: Record<string, unknown>[];
  totals?: Record<string, unknown>;
  company?: string;
}

const fmtDate = (v: unknown, withTime: boolean) => {
  if (!v) return '';
  const d = v instanceof Date ? v : new Date(String(v));
  if (Number.isNaN(d.getTime())) return String(v);
  return d.toLocaleString('en-GB', {
    timeZone: 'Africa/Kigali',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
  });
};

function cellText(col: ExportColumn, v: unknown): string {
  if (v === null || v === undefined) return '';
  switch (col.type) {
    case 'money':
      return Number(v).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
    case 'number':
      return Number(v).toLocaleString('en-US');
    case 'weight':
      return `${Number(v).toLocaleString('en-US', { maximumFractionDigits: 1 })}`;
    case 'date':
      return /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? String(v) : fmtDate(v, false);
    case 'datetime':
      return fmtDate(v, true);
    default:
      return String(v);
  }
}

export async function sendXlsx(res: Response, t: ExportTable) {
  const wb = new ExcelJS.Workbook();
  wb.creator = t.company ?? 'Jibu Gas One';
  wb.created = new Date();
  const ws = wb.addWorksheet(t.title.slice(0, 31));
  ws.addRow([t.company ? `${t.company} — ${t.title}` : t.title]).font = { bold: true, size: 14 };
  if (t.subtitle) ws.addRow([t.subtitle]).font = { italic: true, color: { argb: 'FF555555' } };
  ws.addRow([`Generated ${fmtDate(new Date(), true)} (Africa/Kigali)`]).font = { size: 9, color: { argb: 'FF777777' } };
  ws.addRow([]);
  const header = ws.addRow(t.columns.map((c) => c.header));
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B3B5C' } };
    cell.alignment = { vertical: 'middle' };
  });
  for (const r of t.rows) {
    ws.addRow(
      t.columns.map((c) => {
        const v = r[c.key];
        if (v === null || v === undefined) return null;
        if (c.type === 'money' || c.type === 'number' || c.type === 'weight') return Number(v);
        if (c.type === 'datetime' || (c.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(String(v)))) return cellText(c, v);
        return v as string;
      }),
    );
  }
  if (t.totals) {
    const tr = ws.addRow(t.columns.map((c, i) => (i === 0 ? 'Total' : t.totals![c.key] ?? null)));
    tr.font = { bold: true };
  }
  t.columns.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    col.width = c.width ?? Math.min(40, Math.max(10, c.header.length + 4));
    if (c.type === 'money') col.numFmt = '#,##0.00';
    if (c.type === 'weight') col.numFmt = '#,##0.0';
  });
  ws.views = [{ state: 'frozen', ySplit: t.subtitle ? 5 : 4 }];
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${t.filename}.xlsx"`);
  await wb.xlsx.write(res);
  res.end();
}

export function sendPdf(res: Response, t: ExportTable) {
  const doc = new PDFDocument({ size: 'A4', layout: t.columns.length > 7 ? 'landscape' : 'portrait', margin: 36 });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${t.filename}.pdf"`);
  doc.pipe(res);
  const pageW = doc.page.width - 72;
  doc.fillColor('#0B3B5C').fontSize(16).font('Helvetica-Bold').text(t.company ?? 'Jibu Gas One');
  doc.fillColor('#111').fontSize(12).text(t.title);
  if (t.subtitle) doc.fillColor('#555').fontSize(9).font('Helvetica').text(t.subtitle);
  doc.fillColor('#777').fontSize(8).font('Helvetica').text(`Generated ${fmtDate(new Date(), true)} (Africa/Kigali)`);
  doc.moveDown(0.8);

  const totalWeight = t.columns.reduce((s, c) => s + (c.width ?? 12), 0);
  const widths = t.columns.map((c) => ((c.width ?? 12) / totalWeight) * pageW);
  const rowH = 16;
  const drawHeader = () => {
    let x = 36;
    const y = doc.y;
    doc.rect(36, y, pageW, rowH).fill('#0B3B5C');
    doc.fillColor('#fff').font('Helvetica-Bold').fontSize(7.5);
    t.columns.forEach((c, i) => {
      doc.text(c.header, x + 3, y + 4, { width: widths[i] - 6, ellipsis: true, lineBreak: false });
      x += widths[i];
    });
    doc.y = y + rowH;
  };
  drawHeader();
  doc.font('Helvetica').fontSize(7.5);
  const all = t.totals ? [...t.rows, { __total: true, ...t.totals, [t.columns[0].key]: 'Total' }] : t.rows;
  all.forEach((r, idx) => {
    if (doc.y + rowH > doc.page.height - 48) {
      doc.addPage();
      drawHeader();
      doc.font('Helvetica').fontSize(7.5);
    }
    const y = doc.y;
    if (idx % 2 === 1) doc.rect(36, y, pageW, rowH).fill('#F3F5F8');
    let x = 36;
    doc.fillColor('#111').font((r as any).__total ? 'Helvetica-Bold' : 'Helvetica');
    t.columns.forEach((c, i) => {
      const right = c.type === 'money' || c.type === 'number' || c.type === 'weight';
      doc.text(cellText(c, r[c.key]), x + 3, y + 4, { width: widths[i] - 6, ellipsis: true, lineBreak: false, align: right ? 'right' : 'left' });
      x += widths[i];
    });
    doc.y = y + rowH;
  });
  if (!t.rows.length) doc.moveDown().fillColor('#777').text('No records for the selected filters.');
  doc.end();
}

export async function sendExport(res: Response, format: 'xlsx' | 'pdf', t: ExportTable) {
  if (format === 'pdf') return sendPdf(res, t);
  return sendXlsx(res, t);
}
