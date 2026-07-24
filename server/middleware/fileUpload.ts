import { Request, Response, NextFunction } from 'express';
import multer from 'multer';
import path from 'path';
import crypto from 'crypto';
import fs from 'fs/promises';
import { z } from 'zod';
import { VALIDATION_LIMITS, ALLOWED_FILE_TYPES } from '../utils/validation';

// File upload configuration
export const UPLOAD_CONFIG = {
  uploadDir: '/tmp/uploads',
  maxFiles: 10,
  allowedExtensions: {
    // .svg intentionally excluded — see ALLOWED_FILE_TYPES note in utils/validation.ts
    images: ['.jpg', '.jpeg', '.png', '.gif', '.webp'],
    documents: ['.pdf', '.doc', '.docx', '.txt', '.rtf'],
    spreadsheets: ['.xls', '.xlsx', '.csv'],
    archives: ['.zip', '.rar', '.tar', '.gz', '.7z'],
  },
  dangerousExtensions: [
    '.exe',
    '.bat',
    '.cmd',
    '.com',
    '.dll',
    '.scr',
    '.msi',
    '.app',
    '.deb',
    '.rpm',
    '.dmg',
    '.js',
    '.jar',
    '.py',
    '.rb',
    '.php',
    '.sh',
    '.ps1',
    '.vbs',
    '.wsf',
    '.reg',
  ],
  magicNumbers: {
    // Common file signatures (magic numbers) for validation
    'image/jpeg': ['ffd8ffe0', 'ffd8ffe1', 'ffd8ffe2'],
    'image/png': ['89504e47'],
    'image/gif': ['47494638'],
    'image/webp': ['52494646'],
    'application/pdf': ['25504446'],
    'application/zip': ['504b0304', '504b0506', '504b0708'],
    'application/x-rar-compressed': ['526172211a07'],
  },
};

// Custom error class for file validation errors
export class FileValidationError extends Error {
  constructor(
    message: string,
    public code: string,
    public field?: string,
  ) {
    super(message);
    this.name = 'FileValidationError';
  }
}

// Check file extension
const isExtensionAllowed = (filename: string, allowedTypes?: string[]): boolean => {
  const ext = path.extname(filename).toLowerCase();

  // Check if extension is in dangerous list
  if (UPLOAD_CONFIG.dangerousExtensions.includes(ext)) {
    return false;
  }

  // If specific types are allowed, check against them
  if (allowedTypes && allowedTypes.length > 0) {
    const allowedExts = allowedTypes.flatMap((type) => {
      if (type === 'images') return UPLOAD_CONFIG.allowedExtensions.images;
      if (type === 'documents') return UPLOAD_CONFIG.allowedExtensions.documents;
      if (type === 'spreadsheets') return UPLOAD_CONFIG.allowedExtensions.spreadsheets;
      if (type === 'archives') return UPLOAD_CONFIG.allowedExtensions.archives;
      return [];
    });
    return allowedExts.includes(ext);
  }

  // Check against all allowed extensions
  const allAllowed = Object.values(UPLOAD_CONFIG.allowedExtensions).flat();
  return allAllowed.includes(ext);
};

// Validate file content by checking magic numbers
const validateFileContent = async (buffer: Buffer, mimetype: string): Promise<boolean> => {
  const signatures =
    UPLOAD_CONFIG.magicNumbers[mimetype as keyof typeof UPLOAD_CONFIG.magicNumbers];
  if (!signatures) return true; // No signature to check

  const fileSignature = buffer.toString('hex', 0, 8).toLowerCase();
  return signatures.some((sig: string) => fileSignature.startsWith(sig));
};

// Sanitize filename to prevent directory traversal
const sanitizeFilename = (filename: string): string => {
  // Remove any directory path components
  const basename = path.basename(filename);

  // Remove special characters except dots, hyphens, and underscores
  const sanitized = basename
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/\.{2,}/g, '_') // Replace multiple dots
    .replace(/^\./, '_'); // Don't allow files starting with dot

  // Ensure filename isn't empty
  if (!sanitized || sanitized === '_') {
    return `file_${Date.now()}`;
  }

  // Limit filename length
  const ext = path.extname(sanitized);
  const name = path.basename(sanitized, ext);
  if (name.length > 100) {
    return name.substring(0, 100) + ext;
  }

  return sanitized;
};

// Generate secure filename with random component
const generateSecureFilename = (originalFilename: string): string => {
  const sanitized = sanitizeFilename(originalFilename);
  const ext = path.extname(sanitized);
  const name = path.basename(sanitized, ext);
  const randomStr = crypto.randomBytes(8).toString('hex');
  return `${name}_${Date.now()}_${randomStr}${ext}`;
};

// Virus scanning simulation (in production, integrate with actual antivirus API)
const scanForVirus = async (
  buffer: Buffer,
  filename: string,
): Promise<{ clean: boolean; threat?: string }> => {
  // Check for common malware patterns (very basic simulation)
  const bufferStr = buffer.toString('hex').toLowerCase();

  // Known malware signatures (simplified examples)
  const malwareSignatures = [
    { pattern: '4d5a', name: 'Potential executable' }, // MZ header
    { pattern: '7f454c46', name: 'ELF executable' },
    { pattern: '504b0304', name: 'Potential zip bomb' }, // Would need actual analysis
  ];

  for (const signature of malwareSignatures) {
    if (bufferStr.startsWith(signature.pattern)) {
      // For executables, check if they're trying to masquerade as allowed files
      const ext = path.extname(filename).toLowerCase();
      if (
        !UPLOAD_CONFIG.allowedExtensions.archives.includes(ext) &&
        signature.name.includes('executable')
      ) {
        return { clean: false, threat: signature.name };
      }
    }
  }

  // Check for embedded scripts in files
  const textContent = buffer.toString('utf8', 0, Math.min(buffer.length, 10000));
  const scriptPatterns = [
    /<script[\s>]/gi,
    /javascript:/gi,
    /on\w+\s*=/gi, // Event handlers
    /eval\s*\(/gi,
    /document\.write/gi,
  ];

  for (const pattern of scriptPatterns) {
    if (pattern.test(textContent)) {
      return { clean: false, threat: 'Embedded script detected' };
    }
  }

  return { clean: true };
};

// Create multer storage configuration
const storage = multer.memoryStorage(); // Use memory storage for security scanning

// File filter function
const fileFilter = (allowedTypes?: string[]) => {
  return (req: Request, file: Express.Multer.File, cb: multer.FileFilterCallback) => {
    try {
      // Check file extension
      if (!isExtensionAllowed(file.originalname, allowedTypes)) {
        return cb(
          new FileValidationError('File type not allowed', 'INVALID_FILE_TYPE', file.fieldname),
        );
      }

      // Check MIME type
      if (allowedTypes) {
        const mimeTypes = allowedTypes.flatMap((type) => {
          if (type === 'images') return ALLOWED_FILE_TYPES.images;
          if (type === 'documents') return ALLOWED_FILE_TYPES.documents;
          if (type === 'spreadsheets') return ALLOWED_FILE_TYPES.spreadsheets;
          if (type === 'archives') return ALLOWED_FILE_TYPES.archives;
          return [];
        });

        if (!mimeTypes.includes(file.mimetype)) {
          return cb(
            new FileValidationError('Invalid MIME type', 'INVALID_MIME_TYPE', file.fieldname),
          );
        }
      }

      cb(null, true);
    } catch (error) {
      cb(error as Error);
    }
  };
};

// Create multer upload middleware
export const createUploadMiddleware = (options: {
  allowedTypes?: string[];
  maxFileSize?: number;
  maxFiles?: number;
  fieldName?: string;
  multiple?: boolean;
}) => {
  const {
    allowedTypes,
    maxFileSize = VALIDATION_LIMITS.MAX_FILE_SIZE,
    maxFiles = UPLOAD_CONFIG.maxFiles,
    fieldName = 'file',
    multiple = false,
  } = options;

  const upload = multer({
    storage,
    fileFilter: fileFilter(allowedTypes),
    limits: {
      fileSize: maxFileSize,
      files: maxFiles,
      fields: 20, // Max number of fields
      fieldNameSize: 100, // Max field name size
      fieldSize: 1024 * 1024, // Max field value size (1MB)
      headerPairs: 100, // Max header pairs
    },
  });

  return multiple ? upload.array(fieldName, maxFiles) : upload.single(fieldName);
};

// Advanced file validation middleware
export const validateUploadedFile = async (req: Request, res: Response, next: NextFunction) => {
  try {
    // Handle single file
    if (req.file) {
      await validateSingleFile(req.file);
    }

    // Handle multiple files
    if (req.files) {
      if (Array.isArray(req.files)) {
        await Promise.all(req.files.map(validateSingleFile));
      } else {
        // Handle fields with multiple files
        for (const fieldFiles of Object.values(req.files)) {
          await Promise.all(fieldFiles.map(validateSingleFile));
        }
      }
    }

    next();
  } catch (error) {
    // Clean up uploaded files on error
    await cleanupFiles(req);

    if (error instanceof FileValidationError) {
      return res.status(400).json({
        message: error.message,
        code: error.code,
        field: error.field,
      });
    }

    console.error('File validation error:', error);
    res.status(500).json({ message: 'File validation failed' });
  }
};

// Validate a single file
const validateSingleFile = async (file: Express.Multer.File): Promise<void> => {
  // Validate file size
  if (file.size === 0) {
    throw new FileValidationError('File is empty', 'EMPTY_FILE', file.fieldname);
  }

  if (file.size > VALIDATION_LIMITS.MAX_FILE_SIZE) {
    throw new FileValidationError(
      `File size exceeds maximum limit of ${VALIDATION_LIMITS.MAX_FILE_SIZE / (1024 * 1024)}MB`,
      'FILE_TOO_LARGE',
      file.fieldname,
    );
  }

  // Validate file content matches MIME type
  const isValidContent = await validateFileContent(file.buffer, file.mimetype);
  if (!isValidContent) {
    throw new FileValidationError(
      'File content does not match declared type',
      'CONTENT_TYPE_MISMATCH',
      file.fieldname,
    );
  }

  // Scan for viruses/malware
  const scanResult = await scanForVirus(file.buffer, file.originalname);
  if (!scanResult.clean) {
    throw new FileValidationError(
      `Security threat detected: ${scanResult.threat}`,
      'SECURITY_THREAT',
      file.fieldname,
    );
  }

  // Additional image validation
  if (file.mimetype.startsWith('image/')) {
    await validateImage(file);
  }

  // Additional PDF validation
  if (file.mimetype === 'application/pdf') {
    await validatePDF(file);
  }

  // Sanitize and secure the filename
  file.filename = generateSecureFilename(file.originalname);
};

// Image-specific validation
const validateImage = async (file: Express.Multer.File): Promise<void> => {
  // Check for image bombs (extremely large dimensions)
  const MAX_DIMENSION = 10000; // pixels
  const MAX_TOTAL_PIXELS = 50000000; // 50 megapixels

  // Basic check for common image headers
  const buffer = file.buffer;

  // PNG dimensions check
  if (file.mimetype === 'image/png') {
    if (buffer.length > 24) {
      const width = buffer.readUInt32BE(16);
      const height = buffer.readUInt32BE(20);

      if (width > MAX_DIMENSION || height > MAX_DIMENSION) {
        throw new FileValidationError(
          'Image dimensions are too large',
          'IMAGE_TOO_LARGE',
          file.fieldname,
        );
      }

      if (width * height > MAX_TOTAL_PIXELS) {
        throw new FileValidationError(
          'Total image size (pixels) is too large',
          'IMAGE_BOMB_DETECTED',
          file.fieldname,
        );
      }
    }
  }

  // Check for SVG XSS attacks
  if (file.mimetype === 'image/svg+xml') {
    const svgContent = buffer.toString('utf8');
    const dangerousPatterns = [
      /<script/gi,
      /javascript:/gi,
      /on\w+\s*=/gi,
      /<iframe/gi,
      /<embed/gi,
      /<object/gi,
    ];

    for (const pattern of dangerousPatterns) {
      if (pattern.test(svgContent)) {
        throw new FileValidationError(
          'SVG contains potentially malicious content',
          'MALICIOUS_SVG',
          file.fieldname,
        );
      }
    }
  }
};

// PDF-specific validation
const validatePDF = async (file: Express.Multer.File): Promise<void> => {
  const pdfContent = file.buffer.toString('utf8', 0, Math.min(file.buffer.length, 10000));

  // Check for embedded JavaScript in PDF
  const dangerousPatterns = [/\/JavaScript/gi, /\/JS/gi, /\/Launch/gi, /\/EmbeddedFile/gi];

  for (const pattern of dangerousPatterns) {
    if (pattern.test(pdfContent)) {
      throw new FileValidationError(
        'PDF contains potentially dangerous content',
        'MALICIOUS_PDF',
        file.fieldname,
      );
    }
  }
};

// Clean up uploaded files
const cleanupFiles = async (req: Request): Promise<void> => {
  try {
    const files: Express.Multer.File[] = [];

    if (req.file) files.push(req.file);
    if (req.files) {
      if (Array.isArray(req.files)) {
        files.push(...req.files);
      } else {
        Object.values(req.files).forEach((fieldFiles) => {
          files.push(...fieldFiles);
        });
      }
    }

    // If files were saved to disk, delete them
    for (const file of files) {
      if (file.path) {
        await fs.unlink(file.path).catch(() => {});
      }
    }
  } catch (error) {
    console.error('Error cleaning up files:', error);
  }
};

// File metadata validation schema
export const fileMetadataSchema = z.object({
  originalname: z.string().max(255),
  mimetype: z.string(),
  size: z.number().max(VALIDATION_LIMITS.MAX_FILE_SIZE),
  encoding: z.string(),
  fieldname: z.string().max(100),
});

// Create middleware for specific file types
export const uploadImage = createUploadMiddleware({
  allowedTypes: ['images'],
  maxFileSize: VALIDATION_LIMITS.MAX_IMAGE_SIZE,
  fieldName: 'image',
  multiple: false,
});

export const uploadImages = createUploadMiddleware({
  allowedTypes: ['images'],
  maxFileSize: VALIDATION_LIMITS.MAX_IMAGE_SIZE,
  fieldName: 'images',
  multiple: true,
  maxFiles: 5,
});

export const uploadDocument = createUploadMiddleware({
  allowedTypes: ['documents'],
  maxFileSize: VALIDATION_LIMITS.MAX_DOCUMENT_SIZE,
  fieldName: 'document',
  multiple: false,
});

export const uploadDocuments = createUploadMiddleware({
  allowedTypes: ['documents'],
  maxFileSize: VALIDATION_LIMITS.MAX_DOCUMENT_SIZE,
  fieldName: 'documents',
  multiple: true,
  maxFiles: 10,
});

// Export middleware and utilities
export default {
  createUploadMiddleware,
  validateUploadedFile,
  uploadImage,
  uploadImages,
  uploadDocument,
  uploadDocuments,
  FileValidationError,
  sanitizeFilename,
  generateSecureFilename,
  scanForVirus,
};
