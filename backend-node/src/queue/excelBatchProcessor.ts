import { Job, Queue, Worker } from 'bullmq';
import prisma from '../prismaClient';
import { chromium, firefox, webkit } from 'playwright';
import { ExecutionAgent } from '../agents/ExecutionAgent';
import * as fsSync from 'fs';
import fs from 'fs/promises';
import { supabase } from '../utils/storage';
import { persistVideoArtifacts, persistExecutionResult } from '../services/execution/artifactService';
import { ScriptGenerationAgent } from '../agents/ScriptGenerationAgent';
import redisConnection from '../lib/redis';

export const excelBatchQueueName = 'excel-batch-execution';

export const excelBatchQueue = new Queue(excelBatchQueueName, {
  connection: redisConnection,
});

export const initExcelBatchWorker = (io: any) => {
  const worker = new Worker(
    excelBatchQueueName,
    async (job: Job) => {
      console.log(`[Telemetry] EXCEL_WORKER_RECEIVED\nqueue=${excelBatchQueueName}\njobId=${job.id}\njobName=${job.name}\nsource=${job.data.source}\nparentExecutionId=${job.data.executionId}`);
      if (job.data.source !== 'excel_repository') {
         console.log(`[Telemetry] EXCEL_WORKER_REJECTED: source is not excel_repository`);
         return;
      }
      await processExcelBatch(job, io);
    },
    {
      connection: redisConnection,
      concurrency: 5
    }
  );

  worker.on('failed', (job, err) => {
    console.error(`Excel Batch job ${job?.id} failed:`, err);
  });
};

export async function processExcelBatch(job: Job, io: any) {
  const { executionId, targetUrl, browser, mode, parallelWorkers, children } = job.data;
  
  console.log(`[Telemetry] EXCEL_PARENT_EXECUTION_STARTED`);
  console.log(`parentExecutionId=${executionId}`);
  console.log(`mode=${mode}`);
  console.log(`selectedCount=${children.length}`);

  await prisma.executionLog.update({
    where: { id: executionId },
    data: { status: 'RUNNING', startedAt: new Date() }
  });

  const browserName = (browser || 'chromium').toLowerCase();
  let sharedBrowser: any = null;
  
  if (browserName === 'firefox') {
    sharedBrowser = await firefox.launch({ headless: true, args: ['--disable-blink-features=AutomationControlled', '--disable-web-security'] });
  } else if (browserName === 'webkit' || browserName === 'safari') {
    sharedBrowser = await webkit.launch({ headless: true, args: ['--disable-blink-features=AutomationControlled', '--disable-web-security'] });
  } else if (browserName === 'edge' || browserName === 'msedge') {
    sharedBrowser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--disable-blink-features=AutomationControlled', '--disable-web-security'] });
  } else {
    sharedBrowser = await chromium.launch({ headless: true, args: ['--disable-blink-features=AutomationControlled', '--disable-web-security'] });
  }
  
  console.log(`[Telemetry] EXCEL_BROWSER_STARTED`);
  console.log(`parentExecutionId=${executionId}`);
  console.log(`browser=${browserName}`);

  const execAgent = new ExecutionAgent();
  
  let passedCount = 0;
  let failedCount = 0;
  let skippedCount = 0;

  const executeChild = async (child: any) => {
    let page: any = null;
    let context: any = null;
    let finalStatus = 'FAILED';
    let errorMessage = '';
    let durationMs = 0;
    
    console.log(`[Telemetry] EXCEL_ARTIFACT_LIFECYCLE_STARTED\noriginalId=${child.originalId || child.id}`);
    const childStartTime = Date.now();
    
    console.log(`[Telemetry] EXCEL_CHILD_EXECUTION_STARTED`);
    console.log(`parentExecutionId=${executionId}`);
    console.log(`importedTestCaseId=${child.importedTestCaseId}`);
    console.log(`originalId=${child.originalId || child.id}`);
    
    await prisma.executionLog.update({
      where: { id: child.id },
      data: { status: 'RUNNING', startedAt: new Date() }
    });
    
    io.to(executionId).emit('child_running', { childId: child.id });

    // 1. Create Context
    const path = await import('path');
    const videoDir = path.resolve(process.cwd(), 'temp', 'videos', child.id);
    const screenshotDir = path.resolve(process.cwd(), 'temp', 'screenshots');
    await fs.mkdir(videoDir, { recursive: true }).catch(()=>{});
    await fs.mkdir(screenshotDir, { recursive: true }).catch(()=>{});

    context = await sharedBrowser.newContext({
      recordVideo: { dir: videoDir, size: { width: 1280, height: 720 } },
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      viewport: { width: 1280, height: 720 }
    });
    
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
    });
    
    page = await context.newPage();
    
    console.log(`[Telemetry] EXCEL_CONTEXT_CREATED`);
    console.log(`originalId=${child.originalId || child.id}`);

    // Parse credentials from testData if any
    let credentials = null;
    if (child.testData) {
      try { credentials = JSON.parse(child.testData); } catch(e) {}
    }

    try {
      if (child.source !== 'excel_repository' || !child.steps || !child.targetUrl) {
         console.log(`[Telemetry] EXCEL_EXECUTION_CONTEXT_INVALID`);
         throw new Error("Invalid Excel execution context payload");
      }

      const stepsInstructionCount = child.steps ? child.steps.split(';').filter((s: string) => s.trim().length > 0).length : 1;
      console.log(`[Telemetry] EXCEL_EXECUTION_RECEIVED\nexecutionId=${child.id}\nimportedTestCaseId=${child.importedTestCaseId}\noriginalId=${child.originalId || 'N/A'}\nstepCount=1\nstepsInstructionCount=${stepsInstructionCount}`);
      console.log(`[Telemetry] EXCEL_SCRIPT_CONTEXT\nexecutionId=${child.id}\noriginalId=${child.originalId || 'N/A'}\nscenario="${child.scenario}"\nstepCount=1\nstepsInstructionCount=${stepsInstructionCount}`);

      console.log(`[Telemetry] EXCEL_SCRIPT_INPUT\nexecutionId=${child.id}\noriginalId=${child.originalId || 'N/A'}\nscenario="${child.scenario}"\ntargetUrl="${targetUrl}"\nstepCount=1\nstepsInstructionCount=${stepsInstructionCount}\nsteps=${JSON.stringify(child.steps)}\ntestDataKeys=${JSON.stringify(Object.keys(child.testData || {}))}`);

      let parsedPlanTestData: any = {};
      try {
          if (child.testData) {
              parsedPlanTestData = typeof child.testData === 'string' ? JSON.parse(child.testData) : child.testData;
          }
      } catch (e) {}
      const planReq = `Scenario Name: ${child.scenario}\nSteps:\n${child.steps}\nTest Data: ${JSON.stringify(parsedPlanTestData)}\nExpected Result: ${child.expectedResult || 'None'}`;
      
      console.log(`[Telemetry] EXCEL_EXPECTED_RESULT_INPUT\nexecutionId=${child.id}\noriginalId=${child.originalId || 'N/A'}\nexpectedResultPresent=${!!child.expectedResult}\nexpectedResultLength=${child.expectedResult ? child.expectedResult.length : 0}`);
      console.log(`[Telemetry] EXCEL_SCRIPT_GENERATION_STARTED\nexecutionId=${child.id}\noriginalId=${child.originalId || 'N/A'}\nexpectedScenarioCount=1`);
      const scriptStartTime = Date.now();

      const scriptAgent = new ScriptGenerationAgent(child.id);
      let scriptCode = await scriptAgent.generateScript(child.testName, [planReq], false);

      const parsedScript = JSON.parse(scriptCode || '[]');

      // Authoritative Test Data Override
      // If testData exists, iterate over fill actions and enforce the mapping
      if (Object.keys(parsedPlanTestData).length > 0) {
          for (const action of parsedScript) {
              if (action.action === 'fill' && action.selector) {
                  const selectorLower = action.selector.toLowerCase();
                  for (const [key, val] of Object.entries(parsedPlanTestData)) {
                      if (selectorLower.includes(key.toLowerCase())) {
                          action.value = String(val);
                          break;
                      }
                  }
              }
          }
      }
      scriptCode = JSON.stringify(parsedScript);
      console.log(`[Telemetry] EXCEL_SCRIPT_GENERATION_COMPLETED\nexecutionId=${child.id}\noriginalId=${child.originalId || 'N/A'}\nexpected=1\nactual=${new Set(parsedScript.map((a: any) => a.scenarioName).filter(Boolean)).size}\ndurationMs=${Date.now() - scriptStartTime}`);

      const execResult = await execAgent.executeScript(
        child.id,
        JSON.stringify(parsedScript),
        browserName,
        (type: string, msg: string) => {
           // Silently log or emit to child ID room if UI supports it
        },
        {
          accessibility: false,
          security: false,
          sharedPage: page,
          targetUrl,
          credentials,
          originalId: child.originalId || child.id
        },
        (frame: string) => {} // ignoring live frame for now
      );

      finalStatus = execResult.success ? 'PASSED' : 'FAILED';
      if (!execResult.success) errorMessage = execResult.error || 'Execution failed';
      
      // Handle Video
      const video = page.video();
      
      console.log(`[Telemetry] EXCEL_VIDEO_RECORDING_STOPPED\noriginalId=${child.originalId || child.id}`);
      await page.close().catch(()=>{});
      await context.close().catch(()=>{});

      await persistVideoArtifacts(
          video,
          child.id,
          execResult,
          undefined, // no client video generation for Excel children yet
          [],
          0,
          true,
          child.originalId || child.id
      );
      
      durationMs = Date.now() - childStartTime;
      
      const planDataPayload = JSON.stringify({
          testCases: [], // Can fill if needed
          scriptCode: scriptCode,
          requested_count: 1
      });
      
      await persistExecutionResult(
          child.id,
          finalStatus,
          durationMs,
          execResult?.stepLogs || execResult?.transcriptEvents || [],
          execResult?.stepLogs || execResult?.transcriptEvents || [],
          planDataPayload,
          errorMessage,
          true,
          child.originalId || child.id
      );

    } catch (err: any) {
      finalStatus = 'FAILED';
      errorMessage = err.message;
      durationMs = Date.now() - childStartTime;
      await page.close().catch(()=>{});
      await context.close().catch(()=>{});
      
      await persistExecutionResult(
          child.id,
          finalStatus,
          durationMs,
          [],
          [],
          null,
          errorMessage,
          true,
          child.originalId || child.id
      );
    }

    if (finalStatus === 'PASSED') passedCount++;
    else failedCount++;

    
    // Also update importedTestCase status
    await prisma.importedTestCase.update({
      where: { id: child.importedTestCaseId },
      data: { status: finalStatus, executionLogId: child.id }
    });

    console.log(`[Telemetry] EXCEL_CHILD_EXECUTION_COMPLETED`);
    console.log(`originalId=${child.originalId || child.id}`);
    console.log(`status=${finalStatus}`);
    
    console.log(`[Telemetry] EXCEL_ARTIFACT_LIFECYCLE_COMPLETED\noriginalId=${child.originalId || child.id}`);
    
    io.to(executionId).emit('child_completed', { childId: child.id, status: finalStatus });
  };

  // Execution Orchestration
  if (mode === 'parallel') {
    const limit = pLimit(parallelWorkers || 4);
    const promises = children.map((child: any) => limit(() => executeChild(child)));
    await Promise.all(promises);
  } else {
    for (const child of children) {
      await executeChild(child);
    }
  }

  await sharedBrowser.close().catch(() => {});

  await prisma.executionLog.update({
    where: { id: executionId },
    data: { status: 'COMPLETED', completedAt: new Date() }
  });

  console.log(`[Telemetry] EXCEL_PARENT_EXECUTION_COMPLETED`);
  console.log(`parentExecutionId=${executionId}`);
  console.log(`total=${children.length}`);
  console.log(`passed=${passedCount}`);
  console.log(`failed=${failedCount}`);
  console.log(`skipped=${skippedCount}`);
}

// Simple p-limit implementation
function pLimit(concurrency: number) {
  const queue: any[] = [];
  let activeCount = 0;

  const next = () => {
    activeCount--;
    if (queue.length > 0) {
      queue.shift()();
    }
  };

  return (fn: any) => new Promise((resolve, reject) => {
    const run = async () => {
      activeCount++;
      try {
        resolve(await fn());
      } catch (err) {
        reject(err);
      }
      next();
    };

    if (activeCount < concurrency) {
      run();
    } else {
      queue.push(run);
    }
  });
}
