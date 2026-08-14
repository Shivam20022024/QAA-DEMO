import { exec } from 'child_process';
import util from 'util';
import path from 'path';
import fs from 'fs/promises';
import fsSync from 'fs';

const execAsync = util.promisify(exec);

export async function generateClientVideo(
  rawVideoPath: string,
  stepLogs: any[],
  videoStartTimeMs: number,
  executionId: string
): Promise<string | null> {
  if (!fsSync.existsSync(rawVideoPath)) {
    return null;
  }

  const outputDir = path.dirname(rawVideoPath);
  const clientVideoPath = path.join(outputDir, `${executionId}_client.mp4`);

  try {
    // 1. Identify active windows from step logs
    let activeSegments: { start: number; end: number }[] = [];
    
    for (const step of stepLogs) {
      if (!step.time || step.durationMs == null || step.action === 'EXECUTION_RESULT') {
        continue;
      }
      
      const stepEndTime = new Date(step.time).getTime();
      const stepStartTime = stepEndTime - step.durationMs;
      
      let startOffset = (stepStartTime - videoStartTimeMs) / 1000;
      let endOffset = (stepEndTime - videoStartTimeMs) / 1000;
      
      // Add padding
      startOffset = Math.max(0, startOffset - 0.5);
      endOffset = endOffset + 0.5;
      
      if (endOffset > startOffset) {
        activeSegments.push({ start: startOffset, end: endOffset });
      }
    }

    if (activeSegments.length === 0) {
      console.log('No active segments found for client video, returning null');
      return null;
    }

    // 2. Merge overlapping or very close segments (gap < 1s)
    activeSegments.sort((a, b) => a.start - b.start);
    let mergedSegments: { start: number; end: number }[] = [activeSegments[0]!];
    
    for (let i = 1; i < activeSegments.length; i++) {
      let current = activeSegments[i]!;
      let previous = mergedSegments[mergedSegments.length - 1]!;
      
      if (current.start <= previous.end + 1.0) {
        previous.end = Math.max(previous.end, current.end);
      } else {
        mergedSegments.push(current);
      }
    }

    // 3. Build ffmpeg filter complex string
    if (mergedSegments.length === 1) {
       const seg = mergedSegments[0]!;
       await execAsync(`ffmpeg -y -i "${rawVideoPath}" -ss ${seg.start} -to ${seg.end} -c:v libx264 -preset veryfast -crf 28 "${clientVideoPath}"`);
    } else {
      let filterComplex = '';
      let concatInputs = '';
      
      for (let i = 0; i < mergedSegments.length; i++) {
        const seg = mergedSegments[i]!;
        filterComplex += `[0:v]trim=start=${seg.start.toFixed(2)}:end=${seg.end.toFixed(2)},setpts=PTS-STARTPTS[v${i}]; `;
        concatInputs += `[v${i}]`;
      }
      filterComplex += `${concatInputs}concat=n=${mergedSegments.length}:v=1:a=0[outv]`;
      
      await execAsync(`ffmpeg -y -i "${rawVideoPath}" -filter_complex "${filterComplex}" -map "[outv]" -c:v libx264 -preset veryfast -crf 28 "${clientVideoPath}"`);
    }

    return clientVideoPath;
  } catch (err) {
    console.error("Failed to generate client video:", err);
    return null;
  }
}
