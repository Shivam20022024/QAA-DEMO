import * as xlsx from 'xlsx';
import { mapColumns } from './columnMapper';

export interface ParseResult {
  headers: string[];
  mapping: Record<string, string>;
  rows: any[];
  sheetName: string;
}

export function parseExcelFile(buffer: Buffer, sheetIndex: number = 0): ParseResult {
  const workbook = xlsx.read(buffer, { type: 'buffer' });
  
  if (workbook.SheetNames.length === 0) {
    throw new Error('Excel file has no worksheets');
  }

  const sheetName = workbook.SheetNames[sheetIndex] || workbook.SheetNames[0];
  if (!sheetName) throw new Error('Worksheet not found');
  const worksheet = workbook.Sheets[sheetName];
  if (!worksheet) throw new Error('Worksheet not found in workbook');
  
  // Convert sheet to JSON, treating first row as headers
  const jsonData = xlsx.utils.sheet_to_json(worksheet, { header: 1 }) as any[][];
  
  if (jsonData.length < 2) {
    throw new Error('Worksheet is empty or has no data rows');
  }

  // The first row is headers
  const rawHeaders = jsonData[0] || [];
  const headers = rawHeaders.map(h => (h || '').toString().trim()).filter(h => h.length > 0);
  
  // Map standard columns to found headers
  const mapping = mapColumns(headers);

  // Parse remaining rows into objects mapped by header
  const rows: any[] = [];
  for (let i = 1; i < jsonData.length; i++) {
    const rowArray = jsonData[i];
    if (!rowArray || rowArray.length === 0) continue;
    
    // Skip empty rows
    const isEmpty = rowArray.every(cell => cell === null || cell === undefined || cell === '');
    if (isEmpty) continue;

    const rowObj: any = { _sourceRow: i + 1 }; // Track original row number
    headers.forEach((header, colIndex) => {
      rowObj[header] = rowArray[colIndex];
    });
    
    rows.push(rowObj);
  }

  return {
    headers,
    mapping,
    rows,
    sheetName
  };
}

export function normalizeTestCases(parseResult: ParseResult) {
  const { mapping, rows } = parseResult;
  const normalized = [];

  for (const row of rows) {
    // Determine scenario (required)
    const scenarioCol = mapping['scenario'];
    const scenario = scenarioCol ? row[scenarioCol] : null;
    
    if (!scenario) continue; // Skip rows without a scenario name

    // Parse Test Data
    const testDataCol = mapping['testData'];
    let testData = null;
    if (testDataCol && row[testDataCol]) {
      const tdRaw = String(row[testDataCol]);
      // Assuming test data is either JSON or key=value pairs separated by commas/newlines
      try {
        if (tdRaw.trim().startsWith('{')) {
          testData = JSON.parse(tdRaw);
        } else {
          testData = tdRaw.split(/[\n,;]/).reduce((acc: any, pair) => {
            const [k, ...vParts] = pair.split('=');
            const kStr = k?.trim();
            const vStr = vParts.join('=').trim();
            if (kStr && vStr) acc[kStr] = vStr;
            return acc;
          }, {});
        }
      } catch (e) {
         testData = { raw: tdRaw };
      }
    }

    normalized.push({
      originalId: mapping['testCaseId'] ? String(row[mapping['testCaseId']] || '') : null,
      useCase: mapping['useCase'] ? String(row[mapping['useCase']] || '') : null,
      scenario: String(scenario),
      steps: mapping['steps'] ? String(row[mapping['steps']] || '') : '',
      testData: testData ? JSON.stringify(testData) : null,
      expectedResult: mapping['expectedResult'] ? String(row[mapping['expectedResult']] || '') : null,
      priority: mapping['priority'] ? String(row[mapping['priority']] || '') : null,
      testType: mapping['testType'] ? String(row[mapping['testType']] || '') : null,
      sourceRow: row._sourceRow
    });
  }

  return normalized;
}

export function substituteTestData(stepsStr: string, testDataStr: string | null): string {
  if (!testDataStr) return stepsStr;
  
  try {
    const testData = JSON.parse(testDataStr);
    let resolvedSteps = stepsStr;
    for (const [key, value] of Object.entries(testData)) {
      const regex = new RegExp(`{{${key}}}`, 'g');
      resolvedSteps = resolvedSteps.replace(regex, String(value));
    }
    return resolvedSteps;
  } catch (e) {
    return stepsStr;
  }
}
