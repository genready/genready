#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const COLORS = {
  reset: '\x1b[0m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
};

const SECRET_PATTERNS = [
  // OpenAI API Keys
  {
    name: 'OpenAI API Key',
    pattern: /sk-[a-zA-Z0-9]{20,}/g,
    severity: 'critical',
  },
  {
    name: 'OpenAI API Key (new format)',
    pattern: /sk-proj-[a-zA-Z0-9_-]{20,}/g,
    severity: 'critical',
  },
  // Anthropic API Keys
  {
    name: 'Anthropic API Key',
    pattern: /sk-ant-[a-zA-Z0-9_-]{20,}/g,
    severity: 'critical',
  },
  // Google API Keys
  {
    name: 'Google API Key',
    pattern: /AIza[0-9A-Za-z_-]{35}/g,
    severity: 'critical',
  },
  // Google OAuth
  {
    name: 'Google OAuth Client ID',
    pattern: /[0-9]+-[a-zA-Z0-9_-]{32}\.apps\.googleusercontent\.com/g,
    severity: 'high',
  },
  {
    name: 'Google OAuth Client Secret',
    pattern: /GOCSPX-[a-zA-Z0-9_-]{28}/g,
    severity: 'critical',
  },
  // Generic API Keys
  {
    name: 'Generic API Key',
    pattern: /(?:api[_-]?key|apikey|api[_-]?secret)\s*[:=]\s*["']([a-zA-Z0-9_-]{20,})["']/gi,
    severity: 'high',
  },
  // AWS Keys
  {
    name: 'AWS Access Key ID',
    pattern: /AKIA[0-9A-Z]{16}/g,
    severity: 'critical',
  },
  {
    name: 'AWS Secret Access Key',
    pattern: /(?:aws[_-]?secret[_-]?access[_-]?key)\s*[:=]\s*["']([a-zA-Z0-9/+=]{40})["']/gi,
    severity: 'critical',
  },
  // GitHub Tokens
  {
    name: 'GitHub Personal Access Token',
    pattern: /ghp_[a-zA-Z0-9]{36}/g,
    severity: 'critical',
  },
  {
    name: 'GitHub OAuth Token',
    pattern: /gho_[a-zA-Z0-9]{36}/g,
    severity: 'critical',
  },
  // JWT Secrets
  {
    name: 'JWT Secret',
    pattern: /(?:jwt[_-]?secret|jwt[_-]?key)\s*[:=]\s*["']([a-zA-Z0-9_-]{32,})["']/gi,
    severity: 'critical',
  },
  // Database Connection Strings
  {
    name: 'PostgreSQL Connection String',
    pattern: /postgres(?:ql)?:\/\/[^:\s]+:[^@\s]+@[^:\s]+:\d+\/[^\s]+/gi,
    severity: 'critical',
  },
  {
    name: 'MongoDB Connection String',
    pattern: /mongodb(?:\+srv)?:\/\/[^:\s]+:[^@\s]+@[^\s]+/gi,
    severity: 'critical',
  },
  // Private Keys
  {
    name: 'RSA Private Key',
    pattern: /-----BEGIN (?:RSA )?PRIVATE KEY-----/g,
    severity: 'critical',
  },
  {
    name: 'SSH Private Key',
    pattern: /-----BEGIN OPENSSH PRIVATE KEY-----/g,
    severity: 'critical',
  },
  // Session Secrets
  {
    name: 'Session Secret',
    pattern: /(?:session[_-]?secret|csrf[_-]?secret)\s*[:=]\s*["']([a-zA-Z0-9_-]{32,})["']/gi,
    severity: 'critical',
  },
  // Slack Tokens
  {
    name: 'Slack Token',
    pattern: /xox[baprs]-[0-9a-zA-Z-]{10,}/g,
    severity: 'critical',
  },
  // Stripe Keys
  {
    name: 'Stripe API Key',
    pattern: /sk_live_[0-9a-zA-Z]{24,}/g,
    severity: 'critical',
  },
  // Twilio Keys
  {
    name: 'Twilio API Key',
    pattern: /SK[a-z0-9]{32}/g,
    severity: 'high',
  },
  // Generic high-entropy strings (potential secrets)
  {
    name: 'High Entropy String',
    pattern: /(?:secret|password|token|key|auth)\s*[:=]\s*["']([a-zA-Z0-9+/=_-]{32,})["']/gi,
    severity: 'medium',
    entropy: true,
  },
];

const SAFE_PATTERNS = [
  // Environment variable references (safe)
  /process\.env\./,
  /import\.meta\.env\./,
  /process\.env\[/,
  // Placeholders and examples
  /your[_-]api[_-]key[_-]here/i,
  /example[_-]key/i,
  /placeholder/i,
  /sk-1234/,
  /sk-test/i,
  /your[_-]secret/i,
  /change[_-]me/i,
  /replace[_-]with/i,
  // Test/mock values
  /test[_-]key/i,
  /mock[_-]key/i,
  /fake[_-]key/i,
  /dummy[_-]key/i,
  /dev[_-].*[_-]secret/i,
  /dev[_-]only/i,
  // Common non-secrets
  /pk_test_/,
  /pk_live_test/,
  // Documentation patterns
  /<YOUR_/,
  /\[YOUR_/,
  /\{YOUR_/,
  // Empty or template strings
  /['"]{2}/,
  /['"]\s*['"]/,
  // Dynamic generation (Math.random, uuid, etc.)
  /Math\.random\(\)/,
  /randomBytes\(/,
];

const EXCLUDED_PATHS = [
  'node_modules/',
  'dist/',
  '.git/',
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  '.secretsignore',
];

const DANGEROUS_FILENAMES = [
  /cookies.*\.txt$/i,
  /\.pem$/,
  /\.key$/,
  /\.p12$/,
  /\.pfx$/,
  /id_rsa$/,
  /id_ed25519$/,
  /\.keystore$/,
  /\.jks$/,
  /\.env\.local$/,
  /\.env\.production$/,
  /\.env\.[^.]+\.local$/,
  /htpasswd$/,
  /credentials\.json$/i,
  /service[_-]?account.*\.json$/i,
];

function calculateEntropy(str) {
  const len = str.length;
  const frequencies = {};
  
  for (let char of str) {
    frequencies[char] = (frequencies[char] || 0) + 1;
  }
  
  let entropy = 0;
  for (let char in frequencies) {
    const p = frequencies[char] / len;
    entropy -= p * Math.log2(p);
  }
  
  return entropy;
}

function isSafeMatch(secret, fullLine) {
  // Only check if the matched secret itself matches safe patterns
  // Do NOT skip based on the entire line - this would allow bypasses like:
  // const key = process.env.API_KEY || "real-secret-here"
  
  // Check if the secret value itself is a safe pattern
  if (SAFE_PATTERNS.some(pattern => pattern.test(secret))) {
    return true;
  }
  
  // Special case: Check if the line contains context clues that THIS specific match is safe
  // Only for patterns that indicate dynamic generation on the same value
  const dynamicGeneration = /Math\.random\(\)|randomBytes\(|uuid\(|nanoid\(/;
  if (dynamicGeneration.test(fullLine)) {
    // Only skip if the secret appears to be the result of dynamic generation
    // Check if the secret is within a reasonable distance from the generation call
    const secretIndex = fullLine.indexOf(secret);
    const dynamicIndex = fullLine.search(dynamicGeneration);
    if (secretIndex >= 0 && dynamicIndex >= 0 && Math.abs(secretIndex - dynamicIndex) < 50) {
      return true;
    }
  }
  
  return false;
}

function loadSecretsIgnore() {
  const ignoreFile = path.join(process.cwd(), '.secretsignore');
  if (!fs.existsSync(ignoreFile)) {
    return [];
  }
  
  const content = fs.readFileSync(ignoreFile, 'utf8');
  return content
    .split('\n')
    .map(line => line.trim())
    .filter(line => line && !line.startsWith('#'))
    .map(line => new RegExp(line));
}

function shouldExcludePath(filePath) {
  const customIgnores = loadSecretsIgnore();
  return EXCLUDED_PATHS.some(excluded => filePath.includes(excluded)) ||
         customIgnores.some(pattern => pattern.test(filePath));
}

function scanFile(filePath) {
  if (shouldExcludePath(filePath)) {
    return [];
  }
  
  let content;
  try {
    content = fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    return [];
  }
  
  const findings = [];
  const lines = content.split('\n');
  
  lines.forEach((line, lineNumber) => {
    SECRET_PATTERNS.forEach(({ name, pattern, severity, entropy }) => {
      const matches = line.matchAll(pattern);
      
      for (const match of matches) {
        let secret = match[1] || match[0];
        
        // Check if this specific match is safe (not the entire line)
        if (isSafeMatch(secret, line)) {
          continue;
        }
        
        if (entropy) {
          const secretEntropy = calculateEntropy(secret);
          if (secretEntropy < 3.5) {
            continue;
          }
        }
        
        findings.push({
          file: filePath,
          line: lineNumber + 1,
          type: name,
          severity,
          snippet: line.trim().substring(0, 100),
        });
      }
    });
  });
  
  return findings;
}

function getStagedFiles() {
  try {
    const output = execSync('git diff --cached --name-only --diff-filter=ACM', {
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    return output.trim().split('\n').filter(Boolean);
  } catch (error) {
    return [];
  }
}

function getAllFiles(dir, fileList = []) {
  const files = fs.readdirSync(dir);
  
  files.forEach(file => {
    const filePath = path.join(dir, file);
    
    if (shouldExcludePath(filePath)) {
      return;
    }
    
    if (fs.statSync(filePath).isDirectory()) {
      getAllFiles(filePath, fileList);
    } else {
      fileList.push(filePath);
    }
  });
  
  return fileList;
}

function printFindings(findings) {
  if (findings.length === 0) {
    console.log(`${COLORS.green}✓ No secrets detected${COLORS.reset}`);
    return true;
  }
  
  console.log(`\n${COLORS.red}✗ Potential secrets detected:${COLORS.reset}\n`);
  
  const criticalFindings = findings.filter(f => f.severity === 'critical');
  const highFindings = findings.filter(f => f.severity === 'high');
  const mediumFindings = findings.filter(f => f.severity === 'medium');
  
  const printFinding = (finding, index) => {
    const severityColor = finding.severity === 'critical' ? COLORS.red :
                          finding.severity === 'high' ? COLORS.yellow :
                          COLORS.cyan;
    
    console.log(`${index + 1}. ${severityColor}[${finding.severity.toUpperCase()}]${COLORS.reset} ${finding.type}`);
    console.log(`   File: ${COLORS.blue}${finding.file}${COLORS.reset}:${finding.line}`);
    console.log(`   Snippet: ${finding.snippet}`);
    console.log('');
  };
  
  if (criticalFindings.length > 0) {
    console.log(`${COLORS.red}Critical Issues (${criticalFindings.length}):${COLORS.reset}`);
    criticalFindings.forEach(printFinding);
  }
  
  if (highFindings.length > 0) {
    console.log(`${COLORS.yellow}High Priority Issues (${highFindings.length}):${COLORS.reset}`);
    highFindings.forEach(printFinding);
  }
  
  if (mediumFindings.length > 0) {
    console.log(`${COLORS.cyan}Medium Priority Issues (${mediumFindings.length}):${COLORS.reset}`);
    mediumFindings.forEach(printFinding);
  }
  
  console.log(`${COLORS.red}⚠️  Commit blocked due to potential secret exposure${COLORS.reset}`);
  console.log(`${COLORS.yellow}If these are false positives, add patterns to .secretsignore${COLORS.reset}\n`);
  
  return false;
}

function main() {
  const args = process.argv.slice(2);
  const preCommitMode = args.includes('--pre-commit');
  const scanAll = args.includes('--all');
  
  console.log(`${COLORS.cyan}🔍 Secret Scanner${COLORS.reset}`);
  console.log('─'.repeat(50));
  
  let files = [];
  
  if (preCommitMode) {
    console.log('Running in pre-commit mode...\n');
    files = getStagedFiles();
    if (files.length === 0) {
      console.log(`${COLORS.yellow}No staged files to scan${COLORS.reset}`);
      process.exit(0);
    }
  } else if (scanAll) {
    console.log('Scanning all files...\n');
    files = getAllFiles(process.cwd());
  } else {
    files = getStagedFiles();
    if (files.length === 0) {
      console.log('No staged files found. Use --all to scan entire codebase.\n');
      files = getAllFiles(process.cwd());
    }
  }
  
  console.log(`Scanning ${files.length} file(s)...\n`);
  
  const allFindings = [];
  
  files.forEach(file => {
    const basename = path.basename(file);
    if (DANGEROUS_FILENAMES.some(pattern => pattern.test(basename) || pattern.test(file))) {
      allFindings.push({
        file,
        line: 0,
        type: 'Dangerous File',
        severity: 'critical',
        snippet: `File "${basename}" may contain credentials and should not be committed`,
      });
    }
  });

  files.forEach(file => {
    const findings = scanFile(file);
    allFindings.push(...findings);
  });
  
  const success = printFindings(allFindings);
  
  if (!success && preCommitMode) {
    process.exit(1);
  }
  
  process.exit(success ? 0 : 1);
}

if (require.main === module) {
  main();
}

module.exports = { scanFile, SECRET_PATTERNS };
