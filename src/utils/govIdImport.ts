/**
 * Extract government ID numbers from agency remittance spreadsheets
 * (SSS contribution list, Pag-IBIG MCRF, PhilHealth GEP/RF-1 …).
 *
 * Works on any sheet layout as long as there is a header row with:
 *   - a number column:  "SSS Number" | "PAG-IBIG ID / ACCT NO" | "PHIC Number" / "PhilHealth No." | "TIN"
 *   - a person column:  "NAME" | "LAST NAME" + "FIRST NAME" | "ENGAS NO." / "EMPLOYEE ID"
 * Two-row headers and several side-by-side tables in one sheet are handled.
 */
import * as XLSX from "xlsx";

export type GovAgency = "sss" | "pagibig" | "philhealth" | "tin";

export interface GovIdRow {
  agency: GovAgency;
  number: string;
  engas_no?: string;
  name?: string;
  last_name?: string;
  first_name?: string;
  file: string;
  sheet: string;
  row: number; // 1-based, as Excel shows it
}

export interface GovIdFileSummary {
  file: string;
  sheets: { sheet: string; counts: Partial<Record<GovAgency, number>> }[];
  totals: Partial<Record<GovAgency, number>>;
  rows: GovIdRow[];
}

const AGENCY_PATTERNS: Record<GovAgency, RegExp> = {
  sss: /\bSSS\s*(NO|NUMBER|#|ID)\b/,
  pagibig: /PAG\s*-?\s*IBIG\s*(ID|NO|MID|ACCT|NUMBER)|\bMID\s*NO\b|\bHDMF\s*(NO|ID)\b/,
  philhealth: /\bPHIC\b|PHILHEALTH\s*(NO|NUMB|PIN|#|ID)/,
  tin: /^TIN\b|\bTIN\s*(NO|NUMBER|#)?$/,
};

const HELPER_PATTERNS = {
  engas: /\bENGAS\b|EMPLOYEE\s*ID/,
  name: /^(EMPLOYEE\s*|FULL\s*)?NAME\b/,
  last: /LAST\s*NAME|SURNAME/,
  first: /FIRST\s*NAME/,
};

/** Expected digit counts, and the leading-zero padding Excel may have stripped from numeric cells. */
const DIGITS: Record<GovAgency, number[]> = {
  sss: [10],
  pagibig: [12],
  philhealth: [12],
  tin: [9, 12],
};

export const MAX_ROWS = 5000;

const norm = (v: unknown) =>
  String(v ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();

function cellNumber(v: unknown, agency: GovAgency): string {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "number") {
    let d = Math.round(v).toString();
    // Numeric cells lose leading zeros — pad back to the nearest valid length.
    const target = DIGITS[agency].find((n) => n >= d.length && n - d.length <= 2);
    if (target) d = d.padStart(target, "0");
    return d;
  }
  return String(v).trim();
}

const digitsOf = (s: string) => s.replace(/\D/g, "");

function nearest(cols: number[], to: number): number | undefined {
  let best: number | undefined;
  for (const c of cols) if (best === undefined || Math.abs(c - to) < Math.abs(best - to)) best = c;
  return best;
}

function parseSheet(ws: XLSX.WorkSheet, file: string, sheet: string): GovIdRow[] {
  const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: "" });
  if (!aoa.length) return [];

  // Find the header row (look at row r + row r+1 together for two-row headers).
  for (let r = 0; r < Math.min(aoa.length - 1, 40); r++) {
    const width = Math.max(aoa[r]?.length ?? 0, aoa[r + 1]?.length ?? 0);
    const labels: string[] = [];
    for (let c = 0; c < width; c++) {
      const a = norm(aoa[r]?.[c]);
      const b = norm(aoa[r + 1]?.[c]);
      // Only use the next row as header text if it isn't data (no long digit runs)
      labels.push(/\d{5,}/.test(b) ? a : `${a} ${b}`.trim());
    }

    const agencyCols: { agency: GovAgency; col: number }[] = [];
    labels.forEach((label, col) => {
      for (const agency of Object.keys(AGENCY_PATTERNS) as GovAgency[]) {
        if (AGENCY_PATTERNS[agency].test(label)) agencyCols.push({ agency, col });
      }
    });
    if (!agencyCols.length) continue;

    const helper = (re: RegExp) => labels.map((l, i) => (re.test(l) ? i : -1)).filter((i) => i >= 0);
    const engasCols = helper(HELPER_PATTERNS.engas);
    const nameCols = helper(HELPER_PATTERNS.name).filter((c) => !/LAST|FIRST|MIDDLE/.test(labels[c]));
    const lastCols = helper(HELPER_PATTERNS.last);
    const firstCols = helper(HELPER_PATTERNS.first);
    if (!engasCols.length && !nameCols.length && !lastCols.length) continue;

    const out: GovIdRow[] = [];
    for (let i = r + 1; i < aoa.length; i++) {
      const row = aoa[i] ?? [];
      for (const { agency, col } of agencyCols) {
        const number = cellNumber(row[col], agency);
        if (digitsOf(number).length < 6) continue; // blanks, totals, header text

        const ec = nearest(engasCols, col);
        const nc = nearest(nameCols, col);
        const lc = nearest(lastCols, col);
        const fc = nearest(firstCols, col);
        const engas = ec !== undefined ? String(row[ec] ?? "").trim() : "";
        const name = nc !== undefined ? String(row[nc] ?? "").trim() : "";
        const last = lc !== undefined ? String(row[lc] ?? "").trim() : "";
        const first = fc !== undefined ? String(row[fc] ?? "").trim() : "";
        if (!engas && !name && !last) continue;

        out.push({
          agency,
          number,
          engas_no: /^[A-Z]\d{5,9}$/i.test(engas) ? engas.toUpperCase() : undefined,
          name: name || undefined,
          last_name: last || undefined,
          first_name: first || undefined,
          file,
          sheet,
          row: i + 1,
        });
      }
    }
    return out;
  }
  return [];
}

export async function parseGovIdFile(file: File): Promise<GovIdFileSummary> {
  // sheetRows: some templates claim 65k "used" rows of empty formatting —
  // reading them all can exhaust the browser's memory.
  const wb = XLSX.read(await file.arrayBuffer(), { type: "array", sheetRows: MAX_ROWS, dense: true });
  return parseGovIdWorkbook(wb, file.name);
}

export function parseGovIdWorkbook(wb: XLSX.WorkBook, fileName: string): GovIdFileSummary {
  const seen = new Set<string>();
  const rows: GovIdRow[] = [];
  const sheets: GovIdFileSummary["sheets"] = [];
  const totals: GovIdFileSummary["totals"] = {};

  for (const sheet of wb.SheetNames) {
    const parsed = parseSheet(wb.Sheets[sheet], fileName, sheet);
    const counts: Partial<Record<GovAgency, number>> = {};
    for (const r of parsed) {
      // Same person + number repeats across monthly sheets — keep the first.
      const who = r.engas_no || norm(r.name || `${r.last_name}, ${r.first_name}`);
      const key = `${r.agency}|${who}|${digitsOf(r.number)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push(r);
      counts[r.agency] = (counts[r.agency] ?? 0) + 1;
      totals[r.agency] = (totals[r.agency] ?? 0) + 1;
    }
    if (Object.keys(counts).length) sheets.push({ sheet, counts });
  }
  return { file: fileName, sheets, totals, rows };
}
