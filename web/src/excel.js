'use strict';

// Genera los descargables de la web como libros de Excel (.xlsx) con formato:
// título, fecha de generación, encabezado fijo con filtros y columnas tipadas
// (dinero, enteros y fechas quedan como números/fechas reales, no como texto).

const ExcelJS = require('exceljs');

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const BRAND = 'FF195DE2';
const ZONA = 'America/Mexico_City';

const FORMATS = {
  money: '"$"#,##0.00',
  int: '#,##0',
  date: 'dd/mm/yyyy hh:mm',
};

// Excel no guarda zona horaria: se escribe la hora de pared de México
// para que no salga corrida (el servidor en Render corre en UTC).
const partsFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: ZONA,
  hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
});

function toExcelDate(value) {
  if (value === null || value === undefined || value === '') return null;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  const p = Object.fromEntries(partsFmt.formatToParts(d).map((x) => [x.type, x.value]));
  return new Date(Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second));
}

function toCell(value, type) {
  if (type === 'date') return toExcelDate(value);
  if (type === 'money' || type === 'int') {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : String(value);
  }
  return value === null || value === undefined ? '' : String(value);
}

/**
 * @param {object} opts
 * @param {string} opts.title     Título del reporte (fila 1).
 * @param {string} opts.sheetName Nombre de la hoja (máx. 31 caracteres).
 * @param {{header: string, type?: 'text'|'int'|'money'|'date', width?: number}[]} opts.columns
 * @param {any[][]} opts.rows     Filas en el mismo orden que columns.
 * @returns {Promise<Buffer>}
 */
async function buildXlsx({ title, sheetName, columns, rows }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Mi-Stock';
  wb.created = new Date();

  const ws = wb.addWorksheet((sheetName || 'Reporte').slice(0, 31), {
    views: [{ state: 'frozen', ySplit: 4 }],
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });

  const lastCol = columns.length;

  ws.mergeCells(1, 1, 1, lastCol);
  const titleCell = ws.getCell(1, 1);
  titleCell.value = title;
  titleCell.font = { bold: true, size: 14, color: { argb: BRAND } };

  ws.mergeCells(2, 1, 2, lastCol);
  const stamp = new Intl.DateTimeFormat('es-MX', { timeZone: ZONA, dateStyle: 'long', timeStyle: 'short' }).format(new Date());
  const subCell = ws.getCell(2, 1);
  subCell.value = `Mi-Stock · Generado el ${stamp} · ${rows.length} registro(s)`;
  subCell.font = { size: 10, color: { argb: 'FF5F6B7A' } };

  const headerRow = ws.getRow(4);
  columns.forEach((col, i) => {
    const cell = headerRow.getCell(i + 1);
    cell.value = col.header;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BRAND } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  });
  headerRow.height = 22;

  rows.forEach((values, r) => {
    const row = ws.getRow(5 + r);
    columns.forEach((col, i) => {
      const cell = row.getCell(i + 1);
      cell.value = toCell(values[i], col.type);
      if (FORMATS[col.type]) cell.numFmt = FORMATS[col.type];
      if (r % 2 === 1) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3F6FC' } };
    });
  });

  columns.forEach((col, i) => {
    const longest = rows.reduce((max, values) => {
      const v = values[i];
      const len = col.type === 'date' ? 16 : String(v ?? '').length;
      return Math.max(max, len);
    }, col.header.length);
    ws.getColumn(i + 1).width = col.width || Math.min(Math.max(longest + 2, 10), 50);
  });

  ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: lastCol } };

  return Buffer.from(await wb.xlsx.writeBuffer());
}

function xlsxHeaders(filename) {
  return {
    'Content-Type': XLSX_MIME,
    'Content-Disposition': `attachment; filename="${filename}"`,
  };
}

module.exports = { buildXlsx, xlsxHeaders, XLSX_MIME };
