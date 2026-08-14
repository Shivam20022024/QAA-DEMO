export const STANDARD_COLUMNS = {
  testCaseId: ['tc id', 'test case id', 'testcase', 'test id', 'id'],
  useCase: ['use case', 'usecase', 'business use case', 'feature', 'module', 'process'],
  scenario: ['scenario', 'test scenario', 'description', 'title', 'summary', 'name', 'test case'],
  steps: ['test steps', 'steps', 'procedure', 'action', 'actions', 'execution steps'],
  testData: ['test data', 'input data', 'data', 'input', 'parameters'],
  expectedResult: ['expected result', 'expected', 'expected outcome', 'outcome', 'expected results'],
  priority: ['priority', 'severity', 'level', 'importance'],
  testType: ['test type', 'type']
};

export function mapColumns(headers: string[]): Record<string, string> {
  const mapping: Record<string, string> = {};
  
  for (const header of headers) {
    if (!header) continue;
    
    const normalizedHeader = header.toLowerCase().trim().replace(/[^a-z0-9 ]/g, '');
    
    let exactMatchFound = false;

    // Phase 1: Exact matches
    for (const [standardKey, aliases] of Object.entries(STANDARD_COLUMNS)) {
      if (aliases.some(alias => normalizedHeader === alias)) {
        mapping[standardKey] = header;
        exactMatchFound = true;
        break;
      }
    }

    if (exactMatchFound) continue;

    // Phase 2: Fuzzy matches (only if no exact match)
    for (const [standardKey, aliases] of Object.entries(STANDARD_COLUMNS)) {
      if (aliases.some(alias => normalizedHeader.includes(alias))) {
        if (!mapping[standardKey]) {
           mapping[standardKey] = header;
           break;
        }
      }
    }
  }
  
  return mapping;
}
