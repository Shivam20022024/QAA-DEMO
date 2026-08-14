import * as fsSync from 'fs';
import fs from 'fs/promises';
import { supabase } from '../../utils/storage';
import prisma from '../../prismaClient';

/**
 * Handles processing and uploading the Playwright video, as well as saving screenshot/video DB records.
 * @param video Playwright Video object
 * @param executionId The ExecutionLog ID
 * @param execResult The result object from ExecutionAgent
 * @param generateClientVideoFn (Optional) Function to generate client video (only used in normal runs)
 * @param finalStepLogs Step logs for client video overlay
 * @param videoStartTimeMs Start time for client video sync
 * @param isExcel True if called from excel batch processor for telemetry formatting
 * @param originalId Original test case ID for telemetry
 */
export async function persistVideoArtifacts(
  video: any, 
  executionId: string, 
  execResult: any,
  generateClientVideoFn?: (videoPath: string, finalStepLogs: any[], videoStartTimeMs: number, executionId: string) => Promise<string | null>,
  finalStepLogs: any[] = [],
  videoStartTimeMs: number = 0,
  isExcel: boolean = false,
  originalId: string = ''
) {
  let finalVideoUrl = execResult?.videoUrl || null;
  let clientVideoUrl: string | null = null;
  
  if (video) {
    try {
      const videoPath = await video.path();
      if (fsSync.existsSync(videoPath)) {
        const stats = fsSync.statSync(videoPath);
        
        if (isExcel) {
           console.log(`[Telemetry] EXCEL_VIDEO_PATH_RESOLVED\noriginalId=${originalId}\nvideoPath=${videoPath}`);
           console.log(`[Telemetry] EXCEL_VIDEO_FILE_VALIDATED\noriginalId=${originalId}\nsizeBytes=${stats.size}`);
        }

        if (stats.size > 0) {
          // Generate client demo video if function provided (normal execution)
          let clientVideoPath = null;
          if (generateClientVideoFn) {
            try {
              clientVideoPath = await generateClientVideoFn(videoPath, finalStepLogs, videoStartTimeMs, executionId);
            } catch (e) {
              console.error("Failed to generate client demo video:", e);
            }
          }

          // Upload full raw video
          const videoData = await fs.readFile(videoPath);
          const { data, error } = await supabase.storage
            .from('videos')
            .upload(`${executionId}.mp4`, videoData, { contentType: 'video/mp4', upsert: true });
            
          if (!error && data) {
            const { data: publicData } = supabase.storage.from('videos').getPublicUrl(data.path);
            finalVideoUrl = publicData.publicUrl;
            if (isExcel) {
                console.log(`[Telemetry] EXCEL_VIDEO_ARTIFACT_PERSISTED\noriginalId=${originalId}\nexecutionId=${executionId}`);
            }
          } else {
             if (isExcel) {
                console.log(`[Telemetry] EXCEL_VIDEO_ARTIFACT_FAILED\noriginalId=${originalId}\nerror=${error?.message || 'Upload failed'}`);
             }
          }

          // Upload client demo video
          if (clientVideoPath && fsSync.existsSync(clientVideoPath)) {
            const clientData = await fs.readFile(clientVideoPath);
            const { data: cData, error: cError } = await supabase.storage
              .from('videos')
              .upload(`${executionId}_client.mp4`, clientData, { contentType: 'video/mp4', upsert: true });
            if (!cError && cData) {
              const { data: cPublicData } = supabase.storage.from('videos').getPublicUrl(cData.path);
              clientVideoUrl = cPublicData.publicUrl;
            }
          }
        }
      }
    } catch (e: any) {
      console.error("Video processing failed in artifact service", e);
      if (isExcel) {
          console.log(`[Telemetry] EXCEL_VIDEO_ARTIFACT_FAILED\noriginalId=${originalId}\nerror=${e.message}`);
      }
    }
  }

  // Save artifacts to DB
  if (clientVideoUrl) {
    await prisma.video.create({
      data: { executionLogId: executionId, url: clientVideoUrl, storagePath: `videos/${executionId}_client.webm` }
    });
  }
  if (finalVideoUrl) {
    await prisma.video.create({
      data: { executionLogId: executionId, url: finalVideoUrl, storagePath: `videos/${executionId}.webm` }
    });
  }
  
  if (execResult?.screenshotUrl) {
    await prisma.screenshot.create({
      data: { executionLogId: executionId, url: execResult.screenshotUrl, storagePath: `screenshots/${executionId}.png` }
    });
    if (isExcel) {
        console.log(`[Telemetry] EXCEL_SCREENSHOT_ARTIFACT_PERSISTED\noriginalId=${originalId}`);
    }
  }
  
  return { finalVideoUrl, clientVideoUrl };
}

/**
 * Persists the final execution status, duration, logs, trace data, and step logs to the ExecutionLog.
 */
export async function persistExecutionResult(
  executionId: string,
  status: string,
  durationMs: number,
  finalStepLogs: any[],
  traceData: any[],
  planDataPayload: string | null,
  logs: string,
  isExcel: boolean = false,
  originalId: string = ''
) {
  
  const updateData: any = {
    status: status,
    completedAt: new Date(),
    durationMs: durationMs, // Fixed from duration to durationMs
    stepLogs: JSON.stringify(finalStepLogs),
    traceData: JSON.stringify(traceData),
    logs: logs
  };
  
  if (planDataPayload) {
     updateData.planData = planDataPayload;
  }
  
  if (isExcel) {
    console.log(`[Telemetry] EXCEL_RESULT_PERSIST_STARTED\nexecutionId=${executionId}\noriginalId=${originalId}\nstatus=${status}`);
  }

  try {
    await prisma.executionLog.update({
      where: { id: executionId },
      data: updateData
    });
    
    if (isExcel) {
        if (traceData && traceData.length > 0) {
            console.log(`[Telemetry] EXCEL_TRACE_ARTIFACT_PERSISTED\noriginalId=${originalId}`);
        }
        console.log(`[Telemetry] EXCEL_EXECUTION_RESULT_PERSISTED\noriginalId=${originalId}`);
        console.log(`[Telemetry] EXCEL_DURATION_PERSISTED\noriginalId=${originalId}\ndurationMs=${durationMs}`);
        console.log(`[Telemetry] EXCEL_RESULT_PERSIST_COMPLETED\nexecutionId=${executionId}\noriginalId=${originalId}\nstatus=${status}\ndurationMs=${durationMs}`);
    }
  } catch (error: any) {
    console.error(`Failed to persist execution result for ${executionId}:`, error);
    if (isExcel) {
      console.log(`[Telemetry] EXCEL_RESULT_PERSIST_FAILED\nexecutionId=${executionId}\noriginalId=${originalId}\nerror=${error.message}`);
    }
  }
}
