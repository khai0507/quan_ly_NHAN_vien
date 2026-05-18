import * as XLSX from 'xlsx';

type ExportValue = string | number | boolean | null | undefined;

export type ExportColumn = {
  key: string;
  header: string;
};

export type ExportRow = Record<string, ExportValue>;

export type ExportSheet = {
  name: string;
  rows: ExportRow[];
  columns?: ExportColumn[];
};

type NormalizedSheet = {
  name: string;
  columns: ExportColumn[];
  rows: ExportRow[];
};

function sanitizeSheetName(value: string, fallback: string): string {
  const trimmed = value.trim() || fallback;
  return trimmed.replace(/[\\/*?:[\]]/g, ' ').slice(0, 31).trim() || fallback;
}

function stripVietnamese(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function sanitizeFileName(value: string, fallback = 'du-lieu-export'): string {
  const normalized = stripVietnamese(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return normalized || fallback;
}

function escapeCsvCell(value: ExportValue): string {
  if (value === null || value === undefined) {
    return '';
  }

  const text = String(value);
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }

  return text;
}

function buildColumns(rows: ExportRow[], columns?: ExportColumn[]): ExportColumn[] {
  if (columns?.length) {
    return columns;
  }

  const keys = new Set<string>();
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      keys.add(key);
    }
  }

  return [...keys].map((key) => ({ key, header: key }));
}

function normalizeSheet(sheet: ExportSheet, index: number): NormalizedSheet {
  const columns = buildColumns(sheet.rows, sheet.columns);
  return {
    name: sanitizeSheetName(sheet.name, `Sheet ${index + 1}`),
    columns,
    rows: sheet.rows
  };
}

function mapSheetRows(sheet: NormalizedSheet): Record<string, ExportValue>[] {
  return sheet.rows.map((row) => {
    const mapped: Record<string, ExportValue> = {};
    for (const column of sheet.columns) {
      mapped[column.header] = row[column.key];
    }
    return mapped;
  });
}

function estimateColumnWidth(header: string, values: ExportValue[]): number {
  const contentLength = values.reduce<number>((max, value) => Math.max(max, String(value ?? '').length), header.length);
  return Math.min(Math.max(contentLength + 2, 12), 40);
}

export function downloadCsv(fileName: string, sheets: ExportSheet[]): void {
  const normalizedSheets = sheets.map(normalizeSheet).filter((sheet) => sheet.columns.length > 0);
  const lines: string[] = [];

  normalizedSheets.forEach((sheet, index) => {
    if (index > 0) {
      lines.push('');
      lines.push('');
    }

    lines.push(escapeCsvCell(sheet.name));
    lines.push(sheet.columns.map((column) => escapeCsvCell(column.header)).join(','));

    for (const row of sheet.rows) {
      lines.push(sheet.columns.map((column) => escapeCsvCell(row[column.key])).join(','));
    }
  });

  const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `${sanitizeFileName(fileName)}.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
}

export function downloadXlsx(fileName: string, sheets: ExportSheet[]): void {
  const workbook = XLSX.utils.book_new();

  sheets.map(normalizeSheet).forEach((sheet) => {
    const worksheetRows = mapSheetRows(sheet);
    const worksheet = XLSX.utils.json_to_sheet(worksheetRows);
    worksheet['!cols'] = sheet.columns.map((column) => ({
      wch: estimateColumnWidth(column.header, sheet.rows.map((row) => row[column.key]))
    }));
    XLSX.utils.book_append_sheet(workbook, worksheet, sheet.name);
  });

  XLSX.writeFile(workbook, `${sanitizeFileName(fileName)}.xlsx`);
}
