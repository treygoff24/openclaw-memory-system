import * as fs from 'node:fs';
import * as path from 'node:path';

const MAX_PROJECT_STATUS_CHARS = 1000;
const MAX_EPISODIC_CHARS = 500;

/**
 * Get current local date as YYYY-MM-DD string.
 */
function getLocalDateString(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Build extended workspace recovery context.
 * Reads active.md project status + today's episodic TL;DR.
 * Uses absolute paths from workspaceDir (never CWD).
 */
export async function buildWorkspaceRecoveryContext(params: {
  workspaceDir: string;
}): Promise<string> {
  const sections: string[] = [];
  
  // 1. Active project threads
  const projectStatus = readActiveProjectStatus(params.workspaceDir);
  if (projectStatus) {
    sections.push(`<active-threads>\n${projectStatus}\n</active-threads>`);
  }
  
  // 2. Today's episodic TL;DR
  const episodic = readTodayEpisodicSummary(params.workspaceDir);
  if (episodic) {
    sections.push(`<today>\n${episodic}\n</today>`);
  }
  
  if (sections.length === 0) return '';
  return '\n\n' + sections.join('\n\n');
}

/**
 * Read the "Active — Software" and "Active — Policy" sections from active.md
 */
function readActiveProjectStatus(workspaceDir: string): string {
  try {
    const activePath = path.join(workspaceDir, 'memory', 'projects', 'active.md');
    const content = fs.readFileSync(activePath, 'utf8');
    
    // Extract active sections (not parked/archived)
    const lines = content.split('\n');
    const activeLines: string[] = [];
    let inActiveSection = false;
    
    for (const line of lines) {
      // Start collecting at "## Active" sections
      if (/^##\s+Active/.test(line)) {
        inActiveSection = true;
        continue;
      }
      // Stop at any non-Active heading
      if (/^##\s+/.test(line) && !/^##\s+Active/.test(line)) {
        inActiveSection = false;
      }
      if (inActiveSection && line.trim()) {
        // Only include checkbox items (project entries)
        if (line.match(/^- \[[ x]\]/)) {
          // Truncate each line to 150 chars
          activeLines.push(line.length > 150 ? line.slice(0, 147) + '...' : line);
        }
      }
    }
    
    const result = activeLines.join('\n');
    return result.length > MAX_PROJECT_STATUS_CHARS 
      ? result.slice(0, MAX_PROJECT_STATUS_CHARS) + '\n...[truncated]'
      : result;
  } catch {
    return '';
  }
}

/**
 * Read today's episodic file and extract the TL;DR section.
 */
function readTodayEpisodicSummary(workspaceDir: string): string {
  try {
    const dateStr = getLocalDateString(); // YYYY-MM-DD (local time)
    const episodicPath = path.join(workspaceDir, 'memory', 'episodic', `${dateStr}.md`);
    
    const content = fs.readFileSync(episodicPath, 'utf8');
    
    // Extract TL;DR section (between ## TL;DR and the next ## heading)
    const lines = content.split('\n');
    const tldrLines: string[] = [];
    let inTldr = false;
    
    // Skip frontmatter - default to true so content is processed when no frontmatter exists
    let pastFrontmatter = true;
    let frontmatterCount = 0;
    
    for (const line of lines) {
      if (line.trim() === '---') {
        frontmatterCount++;
        if (frontmatterCount >= 2) pastFrontmatter = true;
        continue;
      }
      if (!pastFrontmatter) continue;
      
      // Check for break FIRST - stop at any ## heading if already in TL;DR
      if (inTldr && /^##\s/.test(line)) {
        break;
      }
      // Then check for TL;DR start
      if (/^##\s+TL;DR/.test(line)) {
        inTldr = true;
        continue;
      }
      if (inTldr && line.trim()) {
        tldrLines.push(line);
      }
    }
    
    const result = tldrLines.join('\n');
    return result.length > MAX_EPISODIC_CHARS
      ? result.slice(0, MAX_EPISODIC_CHARS) + '...'
      : result;
  } catch {
    return '';
  }
}

// Export for testing
export const __testing = { readActiveProjectStatus, readTodayEpisodicSummary };