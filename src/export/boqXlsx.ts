import type { BuildingProject } from '../model/types';
import { contractBoq, numberedLines, rateBasis } from '../engine/contractBoq';

/**
 * The contract BOQ as an editable Excel workbook. Amounts and totals are
 * formulas, so changing a quantity or rate in Excel reprices the bill.
 */
export async function contractBoqXlsx(m: BuildingProject): Promise<{ base64: string }> {
  const ExcelJS = (await import('exceljs')).default;
  const b = contractBoq(m);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'ArchStudio';
  wb.created = new Date();
  const money = '#,##0.00';
  const bold = { bold: true };
  const head = (row: import('exceljs').Row) => {
    row.font = bold;
    row.eachCell((c) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEDEDED' } };
      c.border = { bottom: { style: 'thin' } };
    });
  };

  // Items first, so the summary can refer to it by name.
  const sum = wb.addWorksheet('Summary', { views: [{ state: 'frozen', ySplit: 5 }] });
  const it = wb.addWorksheet('Bill items', { views: [{ state: 'frozen', ySplit: 1 }] });

  it.columns = [
    { header: 'Bill', key: 'bill', width: 7 },
    { header: 'Floor', key: 'floor', width: 16 },
    { header: 'No.', key: 'no', width: 7 },
    { header: 'Section', key: 'section', width: 22 },
    { header: 'Description', key: 'text', width: 60 },
    { header: 'Unit', key: 'unit', width: 7 },
    { header: 'Qty', key: 'qty', width: 10 },
    { header: 'Material rate', key: 'mr', width: 13 },
    { header: 'Labour rate', key: 'lr', width: 13 },
    { header: 'Material', key: 'mat', width: 14 },
    { header: 'Labour', key: 'lab', width: 14 },
    { header: 'Amount', key: 'amt', width: 15 },
    { header: 'Rate basis', key: 'basis', width: 15 },
  ];
  head(it.getRow(1));
  let r = 2;
  for (const x of b.bills)
    for (const l of b.levels)
      for (const i of numberedLines(b, x.bill, l.id)) {
        const row = it.getRow(r);
        row.values = [x.bill, l.name, i.no, i.section, i.text, i.unit, i.qty, i.material, i.labour];
        row.getCell(10).value = { formula: `ROUND(G${r}*H${r},2)` };
        row.getCell(11).value = { formula: `ROUND(G${r}*I${r},2)` };
        row.getCell(12).value = { formula: `J${r}+K${r}` };
        row.getCell(13).value = rateBasis(m, i.key);
        row.getCell(5).alignment = { wrapText: true, vertical: 'top' };
        r++;
      }
  const last = Math.max(2, r - 1);
  for (const c of [7, 8, 9, 10, 11, 12]) it.getColumn(c).numFmt = money;
  it.autoFilter = { from: 'A1', to: `M${last}` };

  const rng = (col: string) => `'Bill items'!$${col}$2:$${col}$${last}`;
  const levelCols = b.levels.length;
  const col = (n: number) => {
    let s = '';
    for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    return s;
  };
  const cMat = col(2 + levelCols);
  const cLab = col(3 + levelCols);
  const cTot = col(4 + levelCols);

  sum.getCell('A1').value = m.meta.title || 'Project';
  sum.getCell('A1').font = { bold: true, size: 14 };
  sum.getCell('A2').value = 'Bill of quantities · contract summary';
  sum.getCell('A3').value = 'Currency: MVR';
  const hdr = sum.getRow(5);
  hdr.values = ['Bill', 'Description', ...b.levels.map((l) => l.name), 'Material', 'Labour', 'Total'];
  head(hdr);
  sum.getColumn(1).width = 7;
  sum.getColumn(2).width = 34;
  for (let k = 3; k <= 5 + levelCols; k++) {
    sum.getColumn(k).width = 15;
    sum.getColumn(k).numFmt = money;
  }
  let s = 6;
  for (const x of b.bills) {
    const row = sum.getRow(s);
    row.getCell(1).value = x.bill;
    row.getCell(2).value = x.title;
    b.levels.forEach((l, k) => {
      row.getCell(3 + k).value = { formula: `SUMIFS(${rng('L')},${rng('A')},$A${s},${rng('B')},"${l.name.replace(/"/g, '""')}")` };
    });
    row.getCell(3 + levelCols).value = { formula: `SUMIFS(${rng('J')},${rng('A')},$A${s})` };
    row.getCell(4 + levelCols).value = { formula: `SUMIFS(${rng('K')},${rng('A')},$A${s})` };
    row.getCell(5 + levelCols).value = { formula: `${cMat}${s}+${cLab}${s}` };
    s++;
  }
  const first = 6;
  const lastBill = s - 1;
  s++;
  const tot = (label: string, formula: string, isBold = false) => {
    const row = sum.getRow(s);
    row.getCell(2).value = label;
    row.getCell(5 + levelCols).value = { formula };
    if (isBold) row.font = bold;
    return s++;
  };
  const sub = tot('Sub total', `SUM(${cTot}${first}:${cTot}${lastBill})`, true);
  sum.getRow(s).getCell(2).value = 'GST rate';
  sum.getRow(s).getCell(3).value = b.gstPct / 100;
  sum.getRow(s).getCell(3).numFmt = '0%';
  const rateRow = s++;
  const gst = tot(`GST`, `ROUND(${cTot}${sub}*C${rateRow},2)`);
  tot('Total (MVR)', `${cTot}${sub}+${cTot}${gst}`, true);

  const buf = await wb.xlsx.writeBuffer();
  const bytes = new Uint8Array(buf as ArrayBuffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { base64: btoa(bin) };
}
