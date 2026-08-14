import { Router, Response } from 'express';
import { authenticate, AuthRequest } from '../middleware/auth';
import multer from 'multer';
import prisma from '../prismaClient';
import { parseExcelFile, normalizeTestCases, substituteTestData } from '../services/excel/excelParser';
import { executionQueue } from '../queue/executionWorker';
import { excelBatchQueue } from '../queue/excelBatchProcessor';


const router = Router();
// router.use(authenticate);

// Configure multer to hold file in memory for parsing
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

// POST /api/v1/excel/upload
router.post('/upload', upload.single('file'), async (req: AuthRequest, res: Response) => {
  try {
    const file = req.file;
    const { projectId } = req.body;

    if (!file) {
      return res.status(400).json({ error: 'No file provided' });
    }
    if (!projectId) {
      return res.status(400).json({ error: 'Project ID is required' });
    }

    // Ensure project exists and user has access
    const project = await prisma.project.findFirst({
      where: { id: projectId, userId: req.user?.id }
    });
    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    console.log(`[Telemetry] EXCEL_IMPORT_STARTED: project=${projectId}, file=${file.originalname}`);

    // Parse Excel and map columns
    const parseResult = parseExcelFile(file.buffer);
    console.log(`[Telemetry] EXCEL_SHEET_DETECTED: sheet=${parseResult.sheetName}`);
    console.log(`[Telemetry] EXCEL_ROWS_READ: count=${parseResult.rows.length}`);
    console.log(`[Telemetry] EXCEL_COLUMNS_DETECTED: count=${parseResult.headers.length}`);
    
    // Normalize into standard format
    const normalizedCases = normalizeTestCases(parseResult);
    
    // Calculate telemetry stats
    const mappedScenarioCount = normalizedCases.filter(c => c.scenario).length;
    const mappedTestDataCount = normalizedCases.filter(c => c.testData).length;
    const mappingErrors = parseResult.rows.length - normalizedCases.length;
    
    console.log(`[Telemetry] EXCEL_COLUMN_MAPPING_COMPLETED`);
    console.log(`[Telemetry] EXCEL_TESTCASES_NORMALIZED: count=${normalizedCases.length}`);

    if (normalizedCases.length === 0) {
      return res.status(400).json({ error: 'No valid test cases found in the Excel file' });
    }

    // Create DB records
    const repository = await prisma.testRepository.create({
      data: {
        projectId,
        filename: file.originalname,
        status: 'IMPORTED',
        totalCases: normalizedCases.length
      }
    });

    const testCaseInserts = normalizedCases.map(tc => ({
      repositoryId: repository.id,
      originalId: tc.originalId,
      useCase: tc.useCase,
      scenario: tc.scenario,
      steps: tc.steps,
      testData: tc.testData,
      expectedResult: tc.expectedResult,
      priority: tc.priority,
      testType: tc.testType,
      status: 'PENDING'
    }));

    // Batch insert
    await prisma.importedTestCase.createMany({
      data: testCaseInserts
    });

    console.log(`[Telemetry] EXCEL_NORMALIZATION`);
    console.log(`repositoryId=${repository.id}`);
    console.log(`totalCases=${normalizedCases.length}`);
    console.log(`mappedScenarioCount=${mappedScenarioCount}`);
    console.log(`mappedTestDataCount=${mappedTestDataCount}`);
    console.log(`mappingErrors=${mappingErrors}`);
    
    // Log a safe sample structure
    if (normalizedCases.length > 0) {
      const sample = normalizedCases.find(c => c.testData) || normalizedCases[0];
      if (sample) {
        let keys: string[] = [];
        if (sample.testData) {
          try { keys = Object.keys(JSON.parse(sample.testData)); } catch(e) {}
        }
        console.log(`[Telemetry] EXCEL_TESTDATA_PARSED`);
        console.log(`caseId=${sample.originalId || 'unknown'}`);
        console.log(`keys=${JSON.stringify(keys)}`);
      }
    }

    console.log(`[Telemetry] EXCEL_IMPORT_COMPLETED: repoId=${repository.id}`);

    res.json({
      message: 'Excel imported successfully',
      repositoryId: repository.id,
      mapping: parseResult.mapping,
      totalDetected: normalizedCases.length
    });
  } catch (err: any) {
    console.error('Excel upload failed:', err);
    res.status(500).json({ error: 'Failed to import Excel file: ' + err.message });
  }
});

// GET /api/v1/excel/repository/:id
router.get('/repository/:id', async (req: AuthRequest, res: Response) => {
  try {
    const repository = await prisma.testRepository.findUnique({
      where: { id: req.params.id as string },
      include: {
        testCases: true
      }
    });

    if (!repository) {
      return res.status(404).json({ error: 'Repository not found' });
    }

    res.json(repository);
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to fetch repository' });
  }
});

// POST /api/v1/excel/execute-batch
router.post('/execute-batch', async (req: AuthRequest, res: Response) => {
  try {
    const { repositoryId, testCaseIds, targetUrl, browser, executionMode, parallelWorkers } = req.body;
    
    if (!repositoryId || !targetUrl) {
      return res.status(400).json({ error: 'repositoryId and targetUrl are required' });
    }

    const mode = executionMode || 'sequential';
    const limit = parallelWorkers || 1;

    // Fetch repository
    const repository = await prisma.testRepository.findUnique({
      where: { id: repositoryId }
    });
    
    if (!repository) {
      return res.status(404).json({ error: 'Repository not found' });
    }

    // Fetch test cases to execute
    const query: any = { repositoryId };
    if (testCaseIds && testCaseIds.length > 0) {
      query.id = { in: testCaseIds };
    }
    
    const testCasesToRun = await prisma.importedTestCase.findMany({
      where: query
    });

    if (testCasesToRun.length === 0) {
      return res.status(400).json({ error: 'No test cases selected for execution' });
    }

    console.log(`[Telemetry] EXCEL_MAPPING_STARTED`);
    console.log(`[Telemetry] EXCEL_BATCH_CREATED: count=${testCasesToRun.length}`);

    // Create a temporary TestSuite to group these executions
    const suiteName = `Excel Execution: ${repository.filename} - ${new Date().toLocaleString()}`;
    const suite = await prisma.testSuite.create({
      data: {
        name: suiteName,
        projectId: repository.projectId
      }
    });

    // Create the Parent ExecutionLog
    const parentExecution = await prisma.executionLog.create({
      data: {
        suiteId: suite.id,
        status: 'QUEUED',
        browser: browser || 'chromium'
      }
    });

    console.log(`[Telemetry] EXCEL_PARENT_EXECUTION_STARTED`);
    console.log(`repositoryId=${repositoryId}`);
    console.log(`selectedCount=${testCasesToRun.length}`);
    console.log(`mode=${mode.toUpperCase()}`);

    const childExecutions = [];

    // Map each imported case into the existing execution pipeline
    for (const tc of testCasesToRun) {
      console.log(`[Telemetry] EXCEL_EXECUTION_DISPATCHED\nrepositoryId=${repositoryId}\nimportedTestCaseId=${tc.id}\noriginalId=${tc.originalId || 'N/A'}\nscenario="${tc.scenario}"`);

      // 1. Resolve test data placeholders in the steps
      const resolvedSteps = substituteTestData(tc.steps, tc.testData);
      
      let parsedTestData: any = {};
      try {
        if (tc.testData) parsedTestData = JSON.parse(tc.testData);
      } catch (e) {}

      if (!targetUrl || !tc.scenario || !resolvedSteps) {
        console.log(`[Telemetry] EXCEL_EXECUTION_CONTEXT_INVALID\ntargetUrl=${!!targetUrl}\nscenario=${!!tc.scenario}\nsteps=${!!resolvedSteps}`);
        continue;
      }

      const testName = tc.originalId ? `[${tc.originalId}] ${tc.scenario}` : tc.scenario;
      console.log(`[Telemetry] EXCEL_EXECUTION_PAYLOAD\nimportedTestCaseId=${tc.id}\noriginalId=${tc.originalId || 'N/A'}\ntargetUrl=${targetUrl}\nstepCount=${resolvedSteps.length}\ntestDataKeys=${JSON.stringify(Object.keys(parsedTestData))}`);

      // 2. Create child ExecutionLog
      const childExecutionLog = await prisma.executionLog.create({
        data: {
          suiteId: suite.id,
          parentExecutionId: parentExecution.id,
          status: 'QUEUED',
          browser: browser || 'chromium'
        }
      });

      // 3. Update the ImportedTestCase to link the latest execution log
      await prisma.importedTestCase.update({
        where: { id: tc.id },
        data: { executionLogId: childExecutionLog.id }
      });

      childExecutions.push({
        id: childExecutionLog.id,
        testName,
        source: 'excel_repository',
        instruction: resolvedSteps || tc.scenario,
        steps: resolvedSteps,
        importedTestCaseId: tc.id,
        originalId: tc.originalId,
        scenario: tc.scenario,
        testData: parsedTestData,
        targetUrl: targetUrl,
        expectedResult: tc.expectedResult
      });
    }

    if (childExecutions.length === 0) {
      return res.status(400).json({ error: 'No valid test cases with sufficient context found for execution' });
    }

    // 4. Enqueue to BullMQ for excelBatchProcessor to process as a single orchestrator job
    const job = await excelBatchQueue.add(
      'excel-batch-execution',
      {
        executionId: parentExecution.id,
        targetUrl,
        browser: browser || 'chromium',
        mode,
        parallelWorkers: limit,
        children: childExecutions,
        source: 'excel_repository'
      },
      { removeOnComplete: true, removeOnFail: true }
    );
    
    console.log(`[Telemetry] EXCEL_BULLMQ_ENQUEUE\nqueue=excel-batch-execution\njobId=${job.id}\njobName=excel-batch-execution\nsource=excel_repository\nparentExecutionId=${parentExecution.id}\nselectedCount=${childExecutions.length}`);

    for (const child of childExecutions) {
       console.log(`[Telemetry] EXCEL_BULLMQ_JOB_CREATED\njobId=${job.id}\nimportedTestCaseId=${child.importedTestCaseId}\noriginalId=${child.originalId || 'N/A'}`);
    }
    
    console.log(`[Telemetry] EXCEL_MAPPING_COMPLETED`);
    console.log(`[Telemetry] EXCEL_EXECUTION_STARTED`);

    res.json({
      message: `Enqueued Excel execution with ${testCasesToRun.length} tests in ${mode} mode.`,
      suiteId: suite.id,
      parentExecutionId: parentExecution.id,
      executions: childExecutions.map(c => c.id)
    });
  } catch (err: any) {
    console.error('Execute batch failed:', err);
    res.status(500).json({ error: 'Failed to execute batch' });
  }
});

export default router;
