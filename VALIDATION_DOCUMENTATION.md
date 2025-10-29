# Input Validation Documentation

## Overview

This application implements comprehensive input validation and security measures to protect against common web vulnerabilities and ensure data integrity. All user inputs are validated, sanitized, and logged for security purposes.

## Table of Contents

1. [Validation Architecture](#validation-architecture)
2. [Security Features](#security-features)
3. [Validation Types](#validation-types)
4. [API Error Responses](#api-error-responses)
5. [Implementation Guide](#implementation-guide)
6. [Security Best Practices](#security-best-practices)

## Validation Architecture

### Layer 1: Request Limits
- **Location**: `server/middleware/requestLimits.ts`
- **Purpose**: Prevent DoS attacks and resource exhaustion
- **Features**:
  - Request size limits (JSON: 1MB, Files: 10MB)
  - Object depth validation (max 10 levels)
  - Array length limits (max 1000 items)
  - Request timeout (30 seconds default)

### Layer 2: Input Sanitization
- **Location**: `server/utils/sanitization.ts`
- **Purpose**: Remove malicious content and prevent XSS attacks
- **Features**:
  - DOMPurify integration for HTML sanitization
  - XSS pattern detection
  - Unicode normalization
  - SQL injection prevention

### Layer 3: Schema Validation
- **Location**: `shared/enhancedSchemas.ts`
- **Purpose**: Ensure data structure and type correctness
- **Features**:
  - Zod schema validation
  - Cross-field validation
  - Custom business logic validation

### Layer 4: File Upload Security
- **Location**: `server/middleware/fileUpload.ts`
- **Purpose**: Secure file handling
- **Features**:
  - MIME type validation
  - Magic number verification
  - Malware scanning simulation
  - Size restrictions

### Layer 5: Security Logging
- **Location**: `server/utils/securityLogger.ts`
- **Purpose**: Audit trail and threat detection
- **Features**:
  - Comprehensive event logging
  - Security metrics tracking
  - Alert system for critical events

## Security Features

### 1. Email Validation
```typescript
// Enhanced email validation with security checks
- Format validation (RFC 5322 compliant)
- Lowercase normalization
- Maximum length: 255 characters
- Disposable email domain blocking
- SQL injection pattern detection
```

### 2. Password Validation
```typescript
// Strong password requirements
- Minimum length: 8 characters
- Maximum length: 128 characters
- Required: uppercase, lowercase, number, special character
- Common password blacklist
- Sequential character detection
- Username inclusion prevention
```

### 3. URL Validation
```typescript
// Secure URL validation
- Protocol restriction (HTTP/HTTPS only)
- Private IP blocking
- Path traversal prevention
- Maximum length: 2048 characters
- Suspicious pattern detection
```

### 4. File Upload Validation
```typescript
// Comprehensive file security
- Allowed types: images, documents, spreadsheets, archives
- Size limits: Images (5MB), Documents (10MB)
- Content verification via magic numbers
- Malware pattern detection
- Filename sanitization
```

### 5. Text Input Sanitization
```typescript
// XSS prevention for all text inputs
- HTML tag stripping
- JavaScript protocol blocking
- Event handler removal
- CSS expression filtering
```

## Validation Types

### Basic Validators

| Validator | Description | Limits |
|-----------|-------------|---------|
| `emailValidator` | Email addresses | Max 255 chars, RFC compliant |
| `passwordValidator` | Passwords | 8-128 chars, complexity requirements |
| `usernameValidator` | Usernames | 3-30 chars, alphanumeric + `-_` |
| `urlValidator` | URLs | Max 2048 chars, HTTP/HTTPS only |
| `phoneNumberValidator` | Phone numbers | International format |
| `creditCardValidator` | Credit card numbers | Luhn validation |
| `uuidValidator` | UUIDs | v4 format |
| `dateValidator` | Dates | ISO 8601 format |

### Custom Validators

| Validator | Description | Use Case |
|-----------|-------------|----------|
| `alphanumericValidator` | Configurable alphanumeric | Form fields |
| `slugValidator` | URL-safe slugs | SEO-friendly URLs |
| `hexColorValidator` | Hex color codes | Color inputs |
| `jsonValidator` | JSON strings | API payloads |
| `ipAddressValidator` | IP addresses | Network configs |

### Composite Validators

| Validator | Description | Fields |
|-----------|-------------|---------|
| `addressValidator` | Physical addresses | street, city, state, zip, country |
| `personNameValidator` | Person names | firstName, lastName, middleName |
| `searchQueryValidator` | Search inputs | query, filters, pagination |

## API Error Responses

### Standard Error Format
```json
{
  "message": "Human-readable error message",
  "code": "ERROR_CODE",
  "errors": [
    {
      "field": "fieldName",
      "message": "Specific validation error"
    }
  ],
  "timestamp": "2024-01-01T00:00:00.000Z",
  "requestId": "uuid-request-id"
}
```

### Error Codes

| Code | HTTP Status | Description |
|------|-------------|-------------|
| `VALIDATION_FAILED` | 400 | Input validation failed |
| `INVALID_EMAIL` | 400 | Email format invalid |
| `WEAK_PASSWORD` | 400 | Password doesn't meet requirements |
| `INVALID_FILE_TYPE` | 400 | File type not allowed |
| `FILE_TOO_LARGE` | 413 | File exceeds size limit |
| `PAYLOAD_TOO_LARGE` | 413 | Request body too large |
| `OBJECT_TOO_DEEP` | 400 | Object nesting too deep |
| `XSS_DETECTED` | 400 | XSS attempt detected |
| `SQL_INJECTION` | 400 | SQL injection attempt |
| `RATE_LIMIT_EXCEEDED` | 429 | Too many requests |
| `UNAUTHORIZED` | 401 | Authentication required |
| `FORBIDDEN` | 403 | Access denied |
| `REQUEST_TIMEOUT` | 408 | Request took too long |

### Example Error Responses

#### Validation Error
```json
{
  "message": "Validation failed",
  "code": "VALIDATION_FAILED",
  "errors": [
    {
      "field": "email",
      "message": "Invalid email format"
    },
    {
      "field": "password",
      "message": "Password must contain at least one uppercase letter"
    }
  ],
  "timestamp": "2024-01-01T00:00:00.000Z",
  "requestId": "123e4567-e89b-12d3-a456-426614174000"
}
```

#### File Upload Error
```json
{
  "message": "File validation failed",
  "code": "INVALID_FILE_TYPE",
  "field": "document",
  "details": {
    "allowedTypes": ["application/pdf", "text/plain"],
    "receivedType": "application/x-executable"
  }
}
```

#### Security Threat Detection
```json
{
  "message": "Security threat detected",
  "code": "XSS_DETECTED",
  "field": "comment",
  "timestamp": "2024-01-01T00:00:00.000Z"
}
```

## Implementation Guide

### 1. Basic Route Protection
```typescript
import { enhancedRegisterUserSchema } from '@shared/enhancedSchemas';
import { createValidationMiddleware } from '@server/utils/validation';
import { createSanitizationMiddleware } from '@server/utils/sanitization';
import { createRequestValidationStack } from '@server/middleware/requestLimits';

// Apply validation stack to route
app.post('/api/auth/register',
  ...createRequestValidationStack({
    jsonLimit: 50 * 1024, // 50KB for registration
    timeout: 10000, // 10 second timeout
  }),
  createSanitizationMiddleware({ contentType: 'plain' }),
  createValidationMiddleware(enhancedRegisterUserSchema),
  async (req, res) => {
    // Handler code - inputs are validated and sanitized
  }
);
```

### 2. File Upload Protection
```typescript
import { uploadImage, validateUploadedFile } from '@server/middleware/fileUpload';

app.post('/api/upload/avatar',
  authenticateToken,
  uploadImage, // Multer middleware
  validateUploadedFile, // Content validation
  async (req, res) => {
    const file = req.file; // Validated file
    // Process upload
  }
);
```

### 3. Custom Validation
```typescript
import { z } from 'zod';
import { sanitizedTextValidator } from '@server/utils/sanitization';

const customSchema = z.object({
  title: sanitizedTextValidator(100)
    .refine(val => val.length > 5, 'Title must be at least 5 characters'),
  content: sanitizedTextValidator(5000),
  tags: z.array(z.string().max(20)).max(5).optional(),
});
```

### 4. Logging Security Events
```typescript
import { logValidationFailure, logXSSAttempt } from '@server/utils/securityLogger';

// In validation middleware
if (validationFailed) {
  logValidationFailure('registration', 'email', req.body.email, req.ip, req.user?.id);
  return res.status(400).json({ error: 'Validation failed' });
}

// In XSS detection
if (xssDetected) {
  logXSSAttempt(input, 'comment_field', req.ip, req.user?.id);
  return res.status(400).json({ error: 'Invalid input detected' });
}
```

## Security Best Practices

### 1. Input Validation Checklist
- [ ] Never trust client-side validation
- [ ] Validate at multiple layers (client, API, database)
- [ ] Use allow-lists, not block-lists
- [ ] Sanitize before validation
- [ ] Log all validation failures
- [ ] Implement rate limiting
- [ ] Use HTTPS for all data transmission
- [ ] Implement CSRF protection
- [ ] Use parameterized queries

### 2. Common Vulnerabilities Prevented
- **XSS (Cross-Site Scripting)**: DOMPurify + pattern detection
- **SQL Injection**: Parameterized queries + input sanitization
- **Path Traversal**: Filename sanitization + path validation
- **Command Injection**: Input pattern blocking
- **XXE (XML External Entity)**: XML parsing restrictions
- **LDAP Injection**: Special character escaping
- **NoSQL Injection**: MongoDB sanitization
- **File Upload Vulnerabilities**: Type, size, content validation
- **DoS Attacks**: Request limits + timeouts
- **Unicode Attacks**: Normalization + zero-width character removal

### 3. Regular Security Tasks
1. **Daily**: Review security logs for patterns
2. **Weekly**: Check failed validation metrics
3. **Monthly**: Update validation rules based on threats
4. **Quarterly**: Security audit and penetration testing
5. **Ongoing**: Monitor for new vulnerability disclosures

### 4. Emergency Response
If a security breach is detected:
1. Check security logs for attack patterns
2. Identify affected endpoints and data
3. Apply temporary stricter validation rules
4. Block suspicious IPs at infrastructure level
5. Notify security team and stakeholders
6. Patch vulnerability and deploy fix
7. Conduct post-mortem analysis

## Testing Validation

### Unit Testing Example
```typescript
import { emailValidator, passwordValidator } from '@server/utils/validation';

describe('Email Validation', () => {
  it('should reject invalid emails', () => {
    expect(() => emailValidator.parse('invalid')).toThrow();
    expect(() => emailValidator.parse('test@')).toThrow();
    expect(() => emailValidator.parse('@test.com')).toThrow();
  });
  
  it('should accept valid emails', () => {
    expect(emailValidator.parse('user@example.com')).toBe('user@example.com');
  });
  
  it('should reject disposable emails', () => {
    expect(() => emailValidator.parse('test@tempmail.com')).toThrow();
  });
});
```

### Integration Testing
```typescript
describe('API Validation', () => {
  it('should reject oversized payloads', async () => {
    const largePayload = { data: 'x'.repeat(2 * 1024 * 1024) }; // 2MB
    const response = await request(app)
      .post('/api/data')
      .send(largePayload);
    expect(response.status).toBe(413);
    expect(response.body.code).toBe('PAYLOAD_TOO_LARGE');
  });
});
```

## Monitoring and Metrics

### Key Metrics to Track
- Validation failure rate by endpoint
- Most common validation errors
- XSS/SQLi attempt frequency
- File upload rejection reasons
- Request size distribution
- Response time impact of validation

### Alert Thresholds
- \> 100 validation failures/minute from single IP
- \> 10 XSS attempts in 5 minutes
- Any SQL injection attempt
- Malware detection in uploads
- Unusual spike in failed validations

## Support and Updates

For questions or to report security issues:
- Internal: Contact the security team
- Documentation updates: Submit PR to this file
- Security vulnerabilities: Use responsible disclosure process

Last Updated: 2024
Version: 1.0.0